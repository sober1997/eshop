"use client";
import React from "react";
import Hero from "apps/user-ui/src/shared/modules/hero";
import SectionTitle from "apps/user-ui/src/shared/components/section/section-title";
import { useQuery } from "@tanstack/react-query";
import axiosInstance from "../utils/axiosInstance";
import ProductCard from "../shared/components/cards/product-card";

const Page = () => {
  const {
    data: products,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["products"],
    queryFn: async () => {
      const res = await axiosInstance.get("/api/v1/products", {
        params: {
          page: 1,
          limit: 10,
          sort: "top_sales",
        },
      });
      return res.data.data;
    },
    staleTime: 1000 * 60 * 2,
  });

  return (
    <div className="bg-[#f5f5f5] text-slate-900">
      <Hero />

      <div className="mx-auto my-10 w-[90%] max-w-[1280px] md:w-[80%]">
        <div className="mb-8">
          <SectionTitle title="Suggested Products" className="mb-6" />

          {isLoading && (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-3 md:grid-cols-4 2xl:grid-cols-5">
              {Array.from({ length: 10 }).map((_, index) => (
                <div
                  key={index}
                  className="h-[250px] animate-pulse rounded-2xl bg-slate-200"
                />
              ))}
            </div>
          )}

          {!isLoading && !isError && (
            <div className="m-auto grid grid-cols-1 gap-5 sm:grid-cols-2 md:grid-cols-4 2xl:grid-cols-5">
              {products?.map((product: any) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Page;
