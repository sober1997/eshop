import type { ProductListQuery, ProductSort } from '../schemas';

// Builds the raw MongoDB stages for catalog listings. Prisma's query API
// cannot express $text search or sort by text score, so listing runs as an
// aggregation that returns one page of ids plus the total; the products
// are then loaded with their relations through Prisma.
//
// Values are written in Extended JSON ({ $oid }, { $date }) because
// Prisma's aggregateRaw takes EJSON.

type Deleted = 'true' | 'false' | 'all';

export type CatalogFilter = Omit<ProductListQuery, 'page' | 'limit' | 'sort'> & {
  deleted?: Deleted;
};

export const buildProductMatch = (filter: CatalogFilter) => {
  const match: Record<string, unknown> = {};

  if (filter.q) match.$text = { $search: filter.q };

  const deleted = filter.deleted ?? 'false';
  if (deleted !== 'all') match.isDeleted = deleted === 'true';

  if (filter.category?.length) {
    match.category =
      filter.category.length === 1
        ? filter.category[0]
        : { $in: filter.category };
  }
  if (filter.subCategory) match.subCategory = filter.subCategory;

  if (filter.minPrice !== undefined || filter.maxPrice !== undefined) {
    match.sale_price = {
      ...(filter.minPrice !== undefined && { $gte: filter.minPrice }),
      ...(filter.maxPrice !== undefined && { $lte: filter.maxPrice }),
    };
  }

  if (filter.colors?.length) match.colors = { $in: filter.colors };
  if (filter.sizes?.length) match.sizes = { $in: filter.sizes };
  if (filter.shopId) match.shopId = { $oid: filter.shopId };

  // An event product has a starting date; { field: null } also matches a
  // missing field, which is how Prisma stores an unset optional.
  if (filter.event === true) match.starting_date = { $ne: null };
  if (filter.event === false) match.starting_date = null;

  return match;
};

// Every sort ends with _id so that pages are stable when the main key ties
// (many products share a price). The catalog indexes end with _id too, so
// MongoDB still reads the page in index order instead of sorting in memory.
export const sortStage = (
  sort: ProductSort | undefined,
  hasQuery: boolean
): Record<string, unknown> => {
  switch (sort ?? (hasQuery ? 'relevance' : 'newest')) {
    case 'relevance':
      // `score` is added by buildListPipeline from { $meta: 'textScore' }.
      return { score: -1, _id: -1 };
    case 'price_asc':
      return { sale_price: 1, _id: 1 };
    case 'price_desc':
      return { sale_price: -1, _id: -1 };
    case 'top_sales':
      return { totalSales: -1, _id: -1 };
    case 'rating':
      return { ratings: -1, _id: -1 };
    case 'newest':
    default:
      return { createdAt: -1, _id: -1 };
  }
};

export const buildListPipeline = (
  filter: CatalogFilter,
  sort: ProductSort | undefined,
  page: number,
  limit: number
) => [
  { $match: buildProductMatch(filter) },
  // Sorting on { $meta: 'textScore' } directly fails when a $facet
  // follows (MongoDB 8 rejects the internal field it generates), so the
  // score is stored as a field first.
  ...(filter.q ? [{ $addFields: { score: { $meta: 'textScore' } } }] : []),
  { $sort: sortStage(sort, Boolean(filter.q)) },
  {
    $facet: {
      ids: [{ $skip: (page - 1) * limit }, { $limit: limit }, { $project: { _id: 1 } }],
      total: [{ $count: 'count' }],
    },
  },
];

type RawId = { $oid: string } | string;
type FacetResult = { ids: { _id: RawId }[]; total: { count: number }[] };

// Reads the single document a $facet stage returns.
export const readFacet = (raw: unknown) => {
  const [result] = (raw as FacetResult[]) ?? [];
  const ids = (result?.ids ?? []).map(({ _id }) =>
    typeof _id === 'string' ? _id : _id.$oid
  );
  return { ids, total: result?.total[0]?.count ?? 0 };
};

// Puts records back in the order the aggregation returned their ids.
export const orderByIds = <T extends { id: string }>(ids: string[], rows: T[]) => {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)).filter((row): row is T => Boolean(row));
};
