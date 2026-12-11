import {
  buildListPipeline,
  buildProductMatch,
  orderByIds,
  readFacet,
  sortStage,
} from './catalog-query';
import { productListQuery } from '../schemas';

describe('productListQuery', () => {
  it('applies defaults and splits comma lists', () => {
    const query = productListQuery.parse({
      category: 'Fashion,Toys',
      colors: ['red', 'blue'],
      minPrice: '10',
      event: 'false',
    });
    expect(query).toMatchObject({
      page: 1,
      limit: 20,
      category: ['Fashion', 'Toys'],
      colors: ['red', 'blue'],
      minPrice: 10,
      event: false,
    });
  });

  it('rejects an inverted price range and relevance without a query', () => {
    expect(
      productListQuery.safeParse({ minPrice: '50', maxPrice: '10' }).success
    ).toBe(false);
    expect(productListQuery.safeParse({ sort: 'relevance' }).success).toBe(
      false
    );
  });
});

describe('buildProductMatch', () => {
  it('hides deleted products by default', () => {
    expect(buildProductMatch({})).toEqual({ isDeleted: false });
  });

  it('translates every filter into a MongoDB condition', () => {
    expect(
      buildProductMatch({
        q: 'jacket',
        category: ['Fashion'],
        subCategory: 'Clothing',
        minPrice: 10,
        maxPrice: 100,
        colors: ['red'],
        sizes: ['M'],
        shopId: '64b7f0c2a1b2c3d4e5f60718',
        event: true,
      })
    ).toEqual({
      $text: { $search: 'jacket' },
      isDeleted: false,
      category: 'Fashion',
      subCategory: 'Clothing',
      sale_price: { $gte: 10, $lte: 100 },
      colors: { $in: ['red'] },
      sizes: { $in: ['M'] },
      shopId: { $oid: '64b7f0c2a1b2c3d4e5f60718' },
      starting_date: { $ne: null },
    });
  });

  it('uses $in for several categories and keeps an open price range open', () => {
    expect(
      buildProductMatch({ category: ['A', 'B'], maxPrice: 5, event: false })
    ).toEqual({
      isDeleted: false,
      category: { $in: ['A', 'B'] },
      sale_price: { $lte: 5 },
      starting_date: null,
    });
  });

  it('lets admins and sellers include deleted products', () => {
    expect(buildProductMatch({ deleted: 'all' })).toEqual({});
    expect(buildProductMatch({ deleted: 'true' })).toEqual({ isDeleted: true });
  });
});

describe('sortStage', () => {
  it('defaults to relevance with a query and newest without one', () => {
    expect(sortStage(undefined, true)).toEqual({ score: -1, _id: -1 });
    expect(sortStage(undefined, false)).toEqual({ createdAt: -1, _id: -1 });
  });

  it('always ends with an _id tie-breaker', () => {
    for (const sort of ['price_asc', 'price_desc', 'top_sales', 'rating'] as const) {
      expect(Object.keys(sortStage(sort, false)).at(-1)).toBe('_id');
    }
  });
});

describe('buildListPipeline', () => {
  it('adds the text score only for a search', () => {
    expect(buildListPipeline({ q: 'x' }, undefined, 1, 10)[1]).toEqual({
      $addFields: { score: { $meta: 'textScore' } },
    });
    expect(buildListPipeline({}, undefined, 1, 10)[1]).toHaveProperty('$sort');
  });

  it('pages inside a $facet that also counts the total', () => {
    const [, , facet] = buildListPipeline({}, 'newest', 3, 10);
    expect(facet).toEqual({
      $facet: {
        ids: [{ $skip: 20 }, { $limit: 10 }, { $project: { _id: 1 } }],
        total: [{ $count: 'count' }],
      },
    });
  });
});

describe('readFacet and orderByIds', () => {
  it('reads EJSON ids and keeps the aggregation order', () => {
    const { ids, total } = readFacet([
      { ids: [{ _id: { $oid: 'b' } }, { _id: { $oid: 'a' } }], total: [{ count: 7 }] },
    ]);
    expect(ids).toEqual(['b', 'a']);
    expect(total).toBe(7);
    expect(orderByIds(ids, [{ id: 'a' }, { id: 'b' }])).toEqual([
      { id: 'b' },
      { id: 'a' },
    ]);
  });

  it('handles an empty result', () => {
    expect(readFacet([{ ids: [], total: [] }])).toEqual({ ids: [], total: 0 });
  });
});
