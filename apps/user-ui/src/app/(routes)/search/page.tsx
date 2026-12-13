"use client";

import { useQuery } from "@tanstack/react-query";
import { Loader2, Sparkles, Type } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import ProductCard from "apps/user-ui/src/shared/components/cards/product-card";
import axiosInstance from "apps/user-ui/src/utils/axiosInstance";

type SearchResult = {
  data: any[];
  meta: {
    mode: "semantic" | "keyword";
    fallbackReason?: string;
    interpreted: { text: string; minPrice?: number; maxPrice?: number };
  };
};

const priceLabel = ({
  minPrice,
  maxPrice,
}: SearchResult["meta"]["interpreted"]) => {
  if (minPrice !== undefined && maxPrice !== undefined)
    return `$${minPrice}–$${maxPrice}`;
  if (maxPrice !== undefined) return `under $${maxPrice}`;
  if (minPrice !== undefined) return `over $${minPrice}`;
  return null;
};

// Natural-language search: the API ranks products by meaning (embeddings
// and vector search) and reads price phrases as filters. When the model is
// unavailable it answers with keyword search, which the page says.
const Results = () => {
  const q = useSearchParams().get("q")?.trim() ?? "";
  const { data, isLoading, isError } = useQuery({
    queryKey: ["search", q],
    queryFn: async () =>
      (
        await axiosInstance.get<SearchResult>("/api/v1/products/search", {
          params: { q, limit: 24 },
        })
      ).data,
    enabled: q.length > 0,
    staleTime: 60_000,
  });

  if (!q) {
    return (
      <p className="py-20 text-center text-slate-500">
        Describe what you are looking for, for example &ldquo;warm waterproof
        jacket under $100&rdquo;.
      </p>
    );
  }
  if (isLoading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="animate-spin text-slate-400" />
      </div>
    );
  }
  if (isError || !data) {
    return (
      <p className="py-20 text-center text-red-600">
        Search failed. Please try again.
      </p>
    );
  }

  const price = priceLabel(data.meta.interpreted);
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center gap-2 text-sm">
        {data.meta.mode === "semantic" ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-3 py-1 font-medium text-violet-700">
            <Sparkles size={14} /> Semantic match
          </span>
        ) : (
          <span
            className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 font-medium text-slate-700"
            title={data.meta.fallbackReason}
          >
            <Type size={14} /> Keyword match
          </span>
        )}
        {data.meta.interpreted.text && (
          <span className="rounded-full border border-slate-200 px-3 py-1 text-slate-600">
            &ldquo;{data.meta.interpreted.text}&rdquo;
          </span>
        )}
        {price && (
          <span className="rounded-full border border-slate-200 px-3 py-1 text-slate-600">
            Price: {price}
          </span>
        )}
      </div>
      {data.data.length === 0 ? (
        <p className="py-20 text-center text-slate-500">No products found.</p>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {data.data.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      )}
    </>
  );
};

const SearchPage = () => (
  <div className="mx-auto w-[92%] max-w-[1280px] py-8 md:w-[80%]">
    <h1 className="mb-4 text-2xl font-semibold text-slate-900">
      Search results
    </h1>
    <Suspense>
      <Results />
    </Suspense>
  </div>
);

export default SearchPage;
