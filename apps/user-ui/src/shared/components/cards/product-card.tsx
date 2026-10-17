"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Ratings from "../ratings";
import { Eye, Heart, ShoppingBag } from "lucide-react";
import ProductDetailsCard from "./product-details-card";
import { useStore } from "apps/user-ui/src/store";
import useUser from "apps/user-ui/src/hooks/useUser";
import useLocationTracking from "apps/user-ui/src/hooks/useLocationTracking";
import useDeviceTracking from "apps/user-ui/src/hooks/useDeviceTracking";
import ProductActionDialog from "./product-action-dialog";

const ProductCard = ({
  product,
  isEvent,
}: {
  product: any;
  isEvent?: boolean;
}) => {
  const [timeLeft, setTimeLeft] = useState("");
  const [open, setOpen] = useState(false);
  const [actionDialog, setActionDialog] = useState<
    "add-to-cart" | "remove-from-wishlist" | "wishlist-added" | null
  >(null);
  const { user } = useUser();
  const location = useLocationTracking();
  const deviceInfo = useDeviceTracking();
  const addToWishlist = useStore((state: any) => state.addToWishlist);
  const addToCart = useStore((state: any) => state.addToCart);
  const removeFromWishlist = useStore((state: any) => state.removeFromWishlist);
  const wishlist = useStore((state: any) => state.wishlist);
  const isWishlisted = wishlist.some((item: any) => item.id === product.id);
  const cart = useStore((state: any) => state.cart);
  const cartQuantity = cart
    .filter((item: any) => item.id === product.id)
    .reduce((total: number, item: any) => total + (item.quantity ?? 0), 0);
  const closeActionDialog = useCallback(() => setActionDialog(null), []);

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

    return undefined;
  }, [isEvent, product?.ending_date]);

  return (
    <div className="group relative w-full overflow-hidden rounded-[22px] border border-slate-200 bg-white shadow-[0_16px_35px_rgba(15,23,42,0.05)] transition duration-300 hover:-translate-y-1 hover:shadow-[0_22px_45px_rgba(15,23,42,0.08)]">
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
              "https://ik.imagekit.io/soberdavid/photo-1595246135406-803418233494.avif"
            }
            alt={product?.title}
            width={300}
            height={300}
            className="aspect-square w-full object-contain"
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
          <button
            type="button"
            aria-label={
              isWishlisted
                ? `Remove ${product?.title} from wishlist`
                : `Add ${product?.title} to wishlist`
            }
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-md transition hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
            onClick={() => {
              if (isWishlisted) {
                setActionDialog("remove-from-wishlist");
                return;
              }

              addToWishlist(
                { ...product, quantity: 1 },
                user,
                location,
                deviceInfo,
              );
              setActionDialog("wishlist-added");
            }}
          >
            <Heart
              size={22}
              aria-hidden="true"
              fill={isWishlisted ? "red" : "transparent"}
              stroke={isWishlisted ? "red" : "#4B5563"}
            />
          </button>

          <button
            type="button"
            aria-label={`View ${product?.title} details`}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-md transition hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
            onClick={() => setOpen(true)}
          >
            <Eye
              className="text-[#4b5563]"
              size={22}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            aria-label={`Add ${product?.title} to cart`}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-md transition hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
            onClick={() => setActionDialog("add-to-cart")}
          >
            <ShoppingBag
              className="text-[#4b5563]"
              size={22}
              aria-hidden="true"
            />
          </button>
        </div>

        {open && (
          <ProductDetailsCard
            data={product}
            setOpen={setOpen}
          ></ProductDetailsCard>
        )}

        {actionDialog && (
          <ProductActionDialog
            mode={actionDialog}
            productName={product?.title || "this product"}
            stock={Number(product?.stock ?? 0)}
            cartQuantity={cartQuantity}
            colors={product?.colors ?? []}
            sizes={product?.sizes ?? []}
            initialOptions={product?.selectedOptions}
            onClose={closeActionDialog}
            onConfirm={(quantity, selectedOptions) => {
              if (actionDialog === "remove-from-wishlist") {
                removeFromWishlist(product.id, user, location, deviceInfo);
              } else if (actionDialog === "add-to-cart") {
                addToCart(
                  { ...product, quantity, selectedOptions },
                  user,
                  location,
                  deviceInfo,
                );
              }
            }}
          />
        )}
      </div>
    </div>
  );
};

export default ProductCard;
