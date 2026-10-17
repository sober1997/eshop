"use client";

import Link from "next/link";
import { ArrowLeft, Heart, ShoppingBag, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";
import ProductActionDialog from "apps/user-ui/src/shared/components/cards/product-action-dialog";
import useDeviceTracking from "apps/user-ui/src/hooks/useDeviceTracking";
import useLocationTracking from "apps/user-ui/src/hooks/useLocationTracking";
import useUser from "apps/user-ui/src/hooks/useUser";
import { useStore } from "apps/user-ui/src/store";
import type { Product } from "apps/user-ui/src/store";

type WishlistAction = {
  mode: "add-to-cart" | "remove-from-wishlist";
  product: Product;
};

const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

const WishlistPage = () => {
  const { user } = useUser();
  const location = useLocationTracking();
  const deviceInfo = useDeviceTracking();
  const wishlist = useStore((state) => state.wishlist);
  const cart = useStore((state) => state.cart);
  const addToCart = useStore((state) => state.addToCart);
  const removeFromWishlist = useStore((state) => state.removeFromWishlist);
  const [activeAction, setActiveAction] = useState<WishlistAction | null>(null);
  const closeActionDialog = useCallback(() => setActiveAction(null), []);

  return (
    <main className="min-h-[65vh] bg-slate-50 py-10 sm:py-14">
      <div className="mx-auto w-[92%] max-w-6xl">
        <Link
          href="/"
          className="inline-flex min-h-10 items-center gap-2 text-sm font-medium text-slate-600 transition hover:text-slate-950"
        >
          <ArrowLeft size={18} aria-hidden="true" />
          Continue shopping
        </Link>

        <div className="mt-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.12em] text-rose-700">
              Your saved items
            </p>
            <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl">
              Wishlist
            </h1>
          </div>
          <p className="pb-1 text-sm text-slate-600">
            {wishlist.length} {wishlist.length === 1 ? "item" : "items"}
          </p>
        </div>

        {wishlist.length === 0 ? (
          <section className="mt-8 rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center shadow-sm">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-rose-50 text-rose-600">
              <Heart size={26} aria-hidden="true" />
            </span>
            <h2 className="mt-5 text-xl font-semibold text-slate-900">
              Your wishlist is empty
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-600">
              Save products you love and come back to them whenever you're
              ready.
            </p>
            <Link
              href="/"
              className="mt-6 inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
            >
              Explore products
            </Link>
          </section>
        ) : (
          <ul className="mt-8 divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {wishlist.map((item) => {
              const imageUrl = item.images?.[0]?.url ?? item.image;
              const cartQuantity = cart
                .filter((cartItem) => cartItem.id === item.id)
                .reduce((total, cartItem) => total + (cartItem.quantity ?? 0), 0);
              const price = Number(item.sale_price ?? item.price ?? 0);

              return (
                <li
                  key={item.id}
                  className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:p-6"
                >
                  <div className="flex min-w-0 flex-1 gap-4">
                    <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100 sm:h-28 sm:w-28">
                      {imageUrl ? (
                        <img
                          src={imageUrl}
                          alt={item.title ?? "Product"}
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <ShoppingBag
                          size={26}
                          className="text-slate-400"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 py-1">
                      {item.slug ? (
                        <Link
                          href={`/product/${item.slug}`}
                          className="line-clamp-2 font-semibold text-slate-900 transition hover:text-blue-700"
                        >
                          {item.title ?? "Product"}
                        </Link>
                      ) : (
                        <h2 className="line-clamp-2 font-semibold text-slate-900">
                          {item.title ?? "Product"}
                        </h2>
                      )}
                      {item.Shop?.name && (
                        <p className="mt-1 text-sm text-slate-500">
                          Sold by {item.Shop.name}
                        </p>
                      )}
                      <p
                        className={`mt-2 text-sm font-semibold ${
                          (item.stock ?? 0) <= 0
                            ? "text-red-600"
                            : "text-slate-900"
                        }`}
                      >
                        {currency.format(price)}
                        {typeof item.stock === "number" &&
                          (item.stock <= 0 ? (
                            <span className="ml-3 text-xs font-medium">
                              Out of stock
                            </span>
                          ) : (
                            <span className="ml-3 text-xs font-medium text-emerald-700">
                              {item.stock} in stock
                            </span>
                          ))}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    <button
                      type="button"
                      disabled={
                        typeof item.stock === "number" &&
                        item.stock <= cartQuantity
                      }
                      className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
                      onClick={() =>
                        setActiveAction({ mode: "add-to-cart", product: item })
                      }
                    >
                      <ShoppingBag size={17} aria-hidden="true" />
                      Add to cart
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${item.title ?? "product"} from wishlist`}
                      className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 transition hover:bg-red-50 hover:text-red-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600"
                      onClick={() =>
                        setActiveAction({
                          mode: "remove-from-wishlist",
                          product: item,
                        })
                      }
                    >
                      <Trash2 size={19} aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {activeAction && (
          <ProductActionDialog
            mode={activeAction.mode}
            productName={activeAction.product.title ?? "this product"}
            stock={activeAction.product.stock ?? 0}
            cartQuantity={cart
              .filter((item) => item.id === activeAction.product.id)
              .reduce((total, item) => total + (item.quantity ?? 0), 0)}
            colors={activeAction.product.colors ?? []}
            sizes={activeAction.product.sizes ?? []}
            initialOptions={activeAction.product.selectedOptions}
            onClose={closeActionDialog}
            onConfirm={(quantity, selectedOptions) => {
              if (activeAction.mode === "remove-from-wishlist") {
                removeFromWishlist(
                  activeAction.product.id,
                  user,
                  location,
                  deviceInfo,
                );
              } else {
                addToCart(
                  {
                    ...activeAction.product,
                    quantity,
                    selectedOptions,
                  },
                  user,
                  location,
                  deviceInfo,
                );
              }
            }}
          />
        )}
      </div>
    </main>
  );
};

export default WishlistPage;
