'use client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import ProductCard from 'apps/user-ui/src/shared/components/cards/product-card';
import axiosInstance from 'apps/user-ui/src/utils/axiosInstance';
import { Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import React, { Suspense, useEffect } from 'react';
import { Range } from 'react-range';

const MIN = 0;
const MAX = 1000;
const LIMIT = 12;
const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
const SORTS = [
  { value: 'newest', label: 'Newest' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
  { value: 'top_sales', label: 'Best selling' },
  { value: 'rating', label: 'Top rated' },
];

type ProductList = {
  data: any[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
};

const csv = (value: string | null) => (value ? value.split(',') : []);

const toggle = (list: string[], value: string) =>
  list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

// The filters live in the URL (/products?category=...&minPrice=...), so a
// filtered list can be shared or reloaded, and the category links elsewhere
// in the store can open this page with a filter already set.
const ProductsList = () => {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [priceRange, setPriceRange] = React.useState<[number, number]>([
    Number(searchParams.get('minPrice') ?? MIN),
    Number(searchParams.get('maxPrice') ?? MAX),
  ]);
  const [tempPriceRange, setTempPriceRange] =
    React.useState<[number, number]>(priceRange);
  const [selectedCategories, setSelectedCategories] = React.useState<string[]>(
    csv(searchParams.get('category'))
  );
  const [selectedSizes, setSelectedSizes] = React.useState<string[]>(
    csv(searchParams.get('sizes'))
  );
  const [sort, setSort] = React.useState(searchParams.get('sort') ?? 'newest');
  const [page, setPage] = React.useState(Number(searchParams.get('page') ?? 1));

  // Same parameters for the address bar and the API request.
  const params = React.useMemo(() => {
    const p = new URLSearchParams();
    if (priceRange[0] > MIN) p.set('minPrice', String(priceRange[0]));
    if (priceRange[1] < MAX) p.set('maxPrice', String(priceRange[1]));
    if (selectedCategories.length) p.set('category', selectedCategories.join(','));
    if (selectedSizes.length) p.set('sizes', selectedSizes.join(','));
    if (sort !== 'newest') p.set('sort', sort);
    if (page > 1) p.set('page', String(page));
    return p;
  }, [priceRange, selectedCategories, selectedSizes, sort, page]);

  useEffect(() => {
    const qs = params.toString();
    router.replace(qs ? `/products?${qs}` : '/products', { scroll: false });
  }, [params, router]);

  const products = useQuery({
    queryKey: ['products', params.toString()],
    queryFn: async () => {
      const query = new URLSearchParams(params);
      query.set('limit', String(LIMIT));
      query.set('event', 'false'); // limited-time offers have their own page
      if (!query.has('sort')) query.set('sort', 'newest');
      const res = await axiosInstance.get<ProductList>(
        `/api/v1/products?${query.toString()}`
      );
      return res.data;
    },
    placeholderData: keepPreviousData, // keep the grid while the next page loads
  });

  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: async () => {
      const res = await axiosInstance.get<{
        data: { categories: string[]; subCategories: Record<string, string[]> };
      }>('/api/v1/categories');
      return res.data.data;
    },
    staleTime: 1000 * 60 * 30,
  });

  // Every filter change starts again from the first page.
  const withFirstPage =
    <T,>(set: React.Dispatch<React.SetStateAction<T>>) =>
    (value: React.SetStateAction<T>) => {
      set(value);
      setPage(1);
    };

  const totalPages = products.data?.pagination.totalPages ?? 1;

  return (
    <div className="w-full bg-[#f5f5f5] pb-10">
      <div className="w-[90%] lg:w-[80%] m-auto">
        <div className="pb-[50px]">
          <h1 className="md:pt-[40px] font-medium text-[44px] leading-1 mb-[14px] font-jost ">
            All Products
          </h1>
          <Link href="/" className="text-[#55585b] hover:underline">
            Home
          </Link>
          <span className="inline-block p-[1.5px] mx-1 bg-[#a8acb0] rounded-full"></span>
          <span className="text-[#55585b]">All Products</span>
        </div>
        <div className="w-full flex flex-col lg:flex-row gap-8">
          {/* sidebar */}
          <aside className="w-full lg:w-[270px] !rounded bg-white p-4 space-y-6 shadow-md self-start">
            <h3 className="text-xl font-Poppins font-medium">Price Filters</h3>
            <div className="ml-2">
              <Range
                step={1}
                min={MIN}
                max={MAX}
                values={tempPriceRange}
                onChange={(values) =>
                  setTempPriceRange(values as [number, number])
                }
                renderTrack={({ props, children }) => {
                  const [min, max] = tempPriceRange;
                  const percentageLeft = ((min - MIN) / (MAX - MIN)) * 100;
                  const percentageRight = ((max - MIN) / (MAX - MIN)) * 100;
                  return (
                    <div
                      {...props}
                      className="h-[6px] bg-blue-200 rounded relative"
                      style={{ ...props.style }}
                    >
                      <div
                        className="absolute h-full bg-blue-600 rounded"
                        style={{
                          left: `${percentageLeft}%`,
                          right: `${100 - percentageRight}%`,
                        }}
                      ></div>
                      {children}
                    </div>
                  );
                }}
                renderThumb={({ props }) => {
                  const { key, ...rest } = props;
                  return (
                    <div
                      key={key}
                      {...rest}
                      className="h-[16px] w-[16px] bg-blue-600 rounded-full shadow-md"
                    />
                  );
                }}
              />
            </div>
            <div className="flex justify-between items-center mt-2">
              <div className="text-sm text-gray-600">
                ${tempPriceRange[0]} - ${tempPriceRange[1]}
                {tempPriceRange[1] === MAX && '+'}
              </div>
              <button
                onClick={() => withFirstPage(setPriceRange)(tempPriceRange)}
                className="text-sm px-4 py-1 bg-gray-200 hover:bg-blue-600 hover:text-white transition !rounded"
              >
                Apply
              </button>
            </div>

            {/* Categories */}
            <h3 className="text-xl font-Poppins font-medium border-b border-b-slate-300 pb-1">
              Categories
            </h3>
            <ul className="space-y-2 !mt-3">
              {categories.isLoading ? (
                <p>Loading...</p>
              ) : (
                categories.data?.categories.map((category) => (
                  <li
                    key={category}
                    className="flex items-center justify-between"
                  >
                    <label className="flex items-center gap-3 text-sm text-gray-700">
                      <input
                        type="checkbox"
                        checked={selectedCategories.includes(category)}
                        onChange={() =>
                          withFirstPage(setSelectedCategories)((prev) =>
                            toggle(prev, category)
                          )
                        }
                        className="accent-blue-600"
                      />
                      {category}
                    </label>
                  </li>
                ))
              )}
            </ul>

            {/* Sizes */}
            <h3 className="text-xl font-Poppins font-medium border-b border-b-slate-300 pb-1">
              Sizes
            </h3>
            <div className="flex flex-wrap gap-2 !mt-3">
              {SIZES.map((size) => (
                <button
                  key={size}
                  onClick={() =>
                    withFirstPage(setSelectedSizes)((prev) => toggle(prev, size))
                  }
                  className={`px-3 py-1 text-sm border !rounded transition ${
                    selectedSizes.includes(size)
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-gray-700 border-gray-300 hover:border-blue-600'
                  }`}
                >
                  {size}
                </button>
              ))}
            </div>
          </aside>

          {/* products */}
          <section className="flex-1">
            <div className="flex items-center justify-between mb-4">
              <p className="text-sm text-gray-600">
                {products.data
                  ? `${products.data.pagination.total} products`
                  : ' '}
              </p>
              <select
                value={sort}
                onChange={(e) => withFirstPage(setSort)(e.target.value)}
                className="text-sm border border-gray-300 rounded px-2 py-1 bg-white"
              >
                {SORTS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            {products.isLoading ? (
              <div className="flex justify-center py-20">
                <Loader2 className="animate-spin text-slate-400" />
              </div>
            ) : products.isError ? (
              <p className="py-20 text-center text-red-600">
                Could not load products. Please try again.
              </p>
            ) : products.data?.data.length === 0 ? (
              <p className="py-20 text-center text-slate-500">
                No products match these filters.
              </p>
            ) : (
              <div
                className={`grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3 transition-opacity ${
                  products.isPlaceholderData ? 'opacity-60' : ''
                }`}
              >
                {products.data?.data.map((product) => (
                  <ProductCard key={product.id} product={product} />
                ))}
              </div>
            )}

            {totalPages > 1 && (
              <div className="flex justify-center items-center gap-2 mt-8">
                <button
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="px-3 py-1 text-sm border border-gray-300 bg-white !rounded disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="text-sm text-gray-600">
                  Page {page} of {totalPages}
                </span>
                <button
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1 text-sm border border-gray-300 bg-white !rounded disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

// useSearchParams needs a Suspense boundary for the page to build.
const ProductsPage = () => (
  <Suspense>
    <ProductsList />
  </Suspense>
);

export default ProductsPage;
