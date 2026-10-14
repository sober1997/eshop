import React, { useEffect, useState } from "react";
import Link from "next/link";
import Ratings from "../ratings";
import { Eye, Heart, ShoppingBag } from "lucide-react";
import ProductDetailsCard from "./product-details-card";

const ProductCard = ({
  product,
  isEvent,
}: {
  product: any;
  isEvent?: boolean;
}) => {
  const [timeLeft, setTimeLeft] = useState("");

  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (isEvent && product?.ending_date) {
      const interval = setInterval(() => {
        const endTime = new Date(product.ending_date).getTime();
        const now = Date.now();
        const diff = endTime - now;

        if (diff <= 0) {
          setTimeLeft("Expired");
          clearInterval(interval);
          return;
        }

        const days = Math.floor(diff / (1000 * 60 * 60 * 24));
        const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
        const minutes = Math.floor((diff / (1000 * 60)) % 60);

        setTimeLeft(`${days}d ${hours}h ${minutes}m`);
      }, 60000);
      return () => clearInterval(interval);
    }
  }, [isEvent, product?.ending_date]);

  return (
    <div className="group w-full overflow-hidden rounded-[22px] border border-slate-200 bg-white shadow-[0_16px_35px_rgba(15,23,42,0.05)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_22px_45px_rgba(15,23,42,0.08)]">
      <div className="relative overflow-hidden">
        {isEvent && (
          <div className="absolute left-3 top-3 z-10 rounded-full bg-red-500 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-white shadow-md">
            Offer
          </div>
        )}
        {product?.stock <= 5 && (
          <div className="absolute right-3 top-3 z-10 rounded-full bg-amber-300 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-800 shadow-md">
            Low stock
          </div>
        )}

        <Link href={`/product/${product?.slug}`} className="block">
          <img
            src={
              product?.images[0]?.url ||
              "https://images.unsplash.com/photo-1595246135406-803418233494?w=600&auto=format&fit=crop&q=60&ixlib=rb-4.1.0&ixid=M3wxMjA3fDB8MHxzZWFyY2h8MTZ8fHBhY2thZ2luZ3xlbnwwfHwwfHx8MA%3D%3D"
            }
            alt={product?.title}
            width={300}
            height={300}
            className="h-[220px] w-full object-cover transition duration-500 group-hover:scale-105"
          />
        </Link>
      </div>

      <div className="space-y-3 p-4">
        <Link
          href={`/shop/${product?.Shop?.id}`}
          className="inline-block text-xs font-medium uppercase tracking-[0.08em] text-blue-600"
        >
          {product?.Shop?.name}
        </Link>

        <Link href={`/product/${product?.slug}`}>
          <h3 className="line-clamp-2 text-base font-semibold leading-6 text-slate-800 hover:text-slate-950">
            {product?.title}
          </h3>
        </Link>

        <div className="mt-2 px-2">
          <Ratings rating={product?.ratings} />
        </div>

        <div className="mt-3 flex justify-between items-center px-2">
          <div className="flex items-center gap-2">
            <span className="text-lg font-bold text-gray-900">
              ${product?.sale_price.toFixed(2)}
            </span>
            <span className="text-sm line-through text-gray-400">
              ${product?.regular_price.toFixed(2)}
            </span>
          </div>
        </div>

        {isEvent && timeLeft && (
          <div className="mt-2">
            <span className="inline-block text-xs bg-orange-100 text-orange-800 px-2 py-1 rounded-full font-semibold">
              {timeLeft}
            </span>
          </div>
        )}

        <div className="absolute z-10 flex flex-col gap-3 right-3 top-10">
          <div className="bg-white rounded-full p-[6px] shadow-md">
            <Heart
              className="cursor-pointer hover:scale-110 transition"
              size={22}
              fill={"red"}
              stroke="red"
            ></Heart>
          </div>

          <div className="bg-white rounded-full p-[6px] shadow-md">
            <Eye
              className="cursor-pointer text-[#4b5563] hover:scale-110 transition"
              size={22}
              onClick={() => setOpen(!open)}
            ></Eye>
          </div>
          <div className="bg-white rounded-full p-[6px] shadow-md">
            <ShoppingBag
              className="cursor-pointer text-[#4b5563] hover:scale-110 transition"
              size={22}
            ></ShoppingBag>
          </div>
        </div>

        {open && (
          <ProductDetailsCard
            data={product}
            setOpen={setOpen}
          ></ProductDetailsCard>
        )}
      </div>
    </div>
  );
};

export default ProductCard;
