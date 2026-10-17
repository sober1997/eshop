"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { Heart, MapPin, MessageCircle, X } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import CartIcon from "apps/user-ui/src/assets/svgs/cart-icon";
import Ratings from "../ratings";
import useUser from "apps/user-ui/src/hooks/useUser";
import useLocationTracking from "apps/user-ui/src/hooks/useLocationTracking";
import useDeviceTracking from "apps/user-ui/src/hooks/useDeviceTracking";
import { useStore } from "apps/user-ui/src/store";
import ProductActionDialog from "./product-action-dialog";

const ProductDetailsCard = ({
  data,
  setOpen,
}: {
  data: any;
  setOpen: (open: boolean) => void;
}) => {
  const [activeImage, setActiveImage] = useState(0);
  const [isSelected, setIsSelected] = useState(data?.colors?.[0] || "");
  const [isSizeSelected, setIsSizeSelected] = useState(data?.sizes?.[0] || "");
  const [quantity, setQuantity] = useState(1);
  const [actionDialog, setActionDialog] = useState<
    "add-to-cart" | "remove-from-wishlist" | "wishlist-added" | null
  >(null);
  const router = useRouter();
  const { user } = useUser();
  const location = useLocationTracking();
  const deviceInfo = useDeviceTracking();
  const addToWishlist = useStore((state: any) => state.addToWishlist);
  const addToCart = useStore((state: any) => state.addToCart);
  const removeFromWishlist = useStore((state: any) => state.removeFromWishlist);
  const wishlist = useStore((state: any) => state.wishlist);
  const isWishlisted = wishlist.some((item: any) => item.id === data.id);
  const cart = useStore((state: any) => state.cart);
  const cartQuantity = cart
    .filter((item: any) => item.id === data.id)
    .reduce((total: number, item: any) => total + (item.quantity ?? 0), 0);
  const stock = Number(data?.stock ?? 0);
  const remainingStock = Math.max(0, stock - cartQuantity);
  const closeActionDialog = useCallback(() => setActionDialog(null), []);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !document.querySelector("[data-product-action-dialog]")
      ) {
        setOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [setOpen]);

  const images = data?.images ?? [];
  const activeImageUrl = images[activeImage]?.url;
  const estimatedDelivery = new Date();
  estimatedDelivery.setDate(estimatedDelivery.getDate() + 5);

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-3 sm:p-6"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${data?.title || "Product"} details`}
        className="relative max-h-[92dvh] w-full max-w-6xl overflow-y-auto rounded-2xl bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          aria-label="Close product details"
          className="absolute right-3 top-3 z-10 rounded-full bg-white p-2 text-slate-600 shadow-md transition hover:text-slate-950"
          onClick={() => setOpen(false)}
        >
          <X size={22} />
        </button>

        <div className="grid grid-cols-1 md:grid-cols-2">
          <div className="min-w-0 p-4 sm:p-6">
            <div className="flex aspect-square items-center justify-center overflow-hidden rounded-xl bg-slate-50">
              {activeImageUrl ? (
                <Image
                  src={activeImageUrl}
                  alt={data?.title || "Product image"}
                  width={700}
                  height={700}
                  className="h-full w-full object-contain"
                />
              ) : (
                <span className="text-sm text-slate-500">
                  No product image available
                </span>
              )}
            </div>

            {images.length > 0 && (
              <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
                {images.map((image: any, index: number) => (
                  <button
                    key={image?.id ?? image?.url ?? index}
                    type="button"
                    aria-label={`Show product image ${index + 1}`}
                    aria-pressed={activeImage === index}
                    className={`h-16 w-16 shrink-0 overflow-hidden rounded-lg border-2 bg-slate-50 ${
                      activeImage === index
                        ? "border-slate-700"
                        : "border-transparent"
                    }`}
                    onClick={() => setActiveImage(index)}
                  >
                    <Image
                      src={image.url}
                      alt=""
                      width={64}
                      height={64}
                      className="h-full w-full object-contain"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="min-w-0 p-4 pt-2 sm:p-6 md:pl-2 md:pt-6">
            <div className="flex items-center gap-3 border-b border-slate-200 pb-4 pr-10">
              <Image
                src={
                  data?.Shop?.avatar ||
                  "https://ik.imagekit.io/soberdavid/default_shop.png"
                }
                alt=""
                width={56}
                height={56}
                className="h-14 w-14 shrink-0 rounded-full object-cover"
              />
              <div className="min-w-0">
                <Link
                  href={`/shop/${data?.Shop?.id}`}
                  className="font-semibold text-slate-900 hover:text-blue-600"
                >
                  {data?.Shop?.name}
                </Link>
                <div className="mt-1">
                  <Ratings rating={data?.Shop?.ratings} />
                </div>
                <p className="mt-1 flex items-center gap-1 text-sm text-slate-600">
                  <MapPin size={16} aria-hidden="true" />
                  {data?.Shop?.location || "Location not available"}
                </p>
              </div>
              <button
                type="button"
                className="ml-auto inline-flex shrink-0 items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-blue-700"
                onClick={() => router.push(`/inbox?shopId=${data?.Shop?.id}`)}
              >
                <MessageCircle size={18} aria-hidden="true" />
                <span className="hidden sm:inline">Chat with seller</span>
                <span className="sm:hidden">Chat</span>
              </button>
            </div>

            <div className="space-y-4 py-5">
              <div>
                <h2 className="text-xl font-semibold text-slate-900 sm:text-2xl">
                  {data?.title}
                </h2>
                {data?.short_description && (
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-600">
                    {data.short_description}
                  </p>
                )}
                {data?.brand && (
                  <p className="mt-2 text-sm text-slate-700">
                    <strong>Brand:</strong> {data.brand}
                  </p>
                )}
              </div>

              {data?.colors?.length > 0 && (
                <div>
                  <p className="text-sm font-semibold text-slate-800">
                    Color: <span className="font-normal">{isSelected}</span>
                  </p>
                  <div className="mt-2 flex gap-2">
                    {data.colors.map((color: string, index: number) => (
                      <button
                        key={`${color}-${index}`}
                        type="button"
                        aria-label={`Select color ${color}`}
                        aria-pressed={color === isSelected}
                        className={`h-8 w-8 rounded-full border-2 transition ${
                          color === isSelected
                            ? "scale-110 border-slate-500 shadow"
                            : "border-slate-200"
                        }`}
                        onClick={() => setIsSelected(color)}
                        style={{ backgroundColor: color }}
                      />
                    ))}
                  </div>
                </div>
              )}

              {data?.sizes?.length > 0 && (
                <div>
                  <p className="text-sm font-semibold text-slate-800">Size</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {data.sizes.map((size: string, index: number) => (
                      <button
                        key={`${size}-${index}`}
                        type="button"
                        aria-pressed={size === isSizeSelected}
                        className={`rounded-md px-3 py-1.5 text-sm transition ${
                          size === isSizeSelected
                            ? "bg-slate-800 text-white"
                            : "bg-slate-100 text-slate-800 hover:bg-slate-200"
                        }`}
                        onClick={() => setIsSizeSelected(size)}
                      >
                        {size}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-baseline gap-3">
                <span className="text-2xl font-bold text-slate-900">
                  ${data?.sale_price}
                </span>
                {data?.regular_price && (
                  <span className="text-base text-slate-500 line-through">
                    ${data.regular_price}
                  </span>
                )}
                <span
                  className={`ml-auto text-sm font-semibold ${
                    remainingStock > 0 ? "text-green-700" : "text-red-600"
                  }`}
                >
                  {stock > 0 ? `${stock} in stock` : "Out of stock"}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center rounded-md border border-slate-200">
                  <button
                    type="button"
                    aria-label="Decrease quantity"
                    className="min-h-11 min-w-11 px-3 py-2 text-slate-800 hover:bg-slate-100"
                    onClick={() =>
                      setQuantity((previous) => Math.max(1, previous - 1))
                    }
                  >
                    -
                  </button>
                  <span className="min-w-10 px-2 text-center">{quantity}</span>
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    disabled={quantity >= remainingStock}
                    className="min-h-11 min-w-11 px-3 py-2 text-slate-800 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                    onClick={() =>
                      setQuantity((previous) =>
                        Math.min(remainingStock, previous + 1),
                      )
                    }
                  >
                    +
                  </button>
                </div>
                <button
                  type="button"
                  className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 font-semibold text-white transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={remainingStock <= 0}
                  onClick={() => setActionDialog("add-to-cart")}
                >
                  <CartIcon width={18} height={18} />
                  {remainingStock <= 0
                    ? "Maximum stock in cart"
                    : cartQuantity > 0
                      ? "Add more to cart"
                      : "Add to cart"}
                </button>
                <button
                  type="button"
                  aria-label={
                    isWishlisted
                      ? "Remove from wishlist"
                      : "Add to wishlist"
                  }
                  className="flex h-11 w-11 items-center justify-center rounded-lg p-2 text-red-500 transition hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
                  onClick={() => {
                    if (isWishlisted) {
                      setActionDialog("remove-from-wishlist");
                      return;
                    }

                    addToWishlist(
                      {
                        ...data,
                        quantity,
                        selectedOptions: {
                          color: isSelected,
                          size: isSizeSelected,
                        },
                      },
                      user,
                      location,
                      deviceInfo,
                    );
                    setActionDialog("wishlist-added");
                  }}
                >
                  <Heart
                    size={24}
                    aria-hidden="true"
                    fill={isWishlisted ? "red" : "transparent"}
                    color={isWishlisted ? "red" : "black"}
                  />
                </button>
              </div>

              <p className="text-sm text-slate-600">
                Estimated delivery:{" "}
                <strong className="font-medium text-slate-800">
                  {estimatedDelivery.toDateString()}
                </strong>
              </p>
            </div>
          </div>
        </div>
      </div>
      {actionDialog && (
        <ProductActionDialog
          mode={actionDialog}
          productName={data?.title || "this product"}
          stock={stock}
          cartQuantity={cartQuantity}
          initialQuantity={quantity}
          colors={data?.colors ?? []}
          sizes={data?.sizes ?? []}
          initialOptions={{ color: isSelected, size: isSizeSelected }}
          onClose={closeActionDialog}
          onConfirm={(selectedQuantity, selectedOptions) => {
            if (actionDialog === "remove-from-wishlist") {
              removeFromWishlist(data.id, user, location, deviceInfo);
            } else if (actionDialog === "add-to-cart") {
              addToCart(
                {
                  ...data,
                  quantity: selectedQuantity,
                  selectedOptions,
                },
                user,
                location,
                deviceInfo,
              );
              setQuantity(selectedQuantity);
            }
          }}
        />
      )}
    </div>,
    document.body,
  );
};

export default ProductDetailsCard;
