"use client";

import Link from "next/link";
import {
  ArrowLeft,
  Loader2,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { syncCartToServer } from "apps/user-ui/src/lib/cart-sync";
import ProductActionDialog from "apps/user-ui/src/shared/components/cards/product-action-dialog";
import useDeviceTracking from "apps/user-ui/src/hooks/useDeviceTracking";
import useLocationTracking from "apps/user-ui/src/hooks/useLocationTracking";
import useUser from "apps/user-ui/src/hooks/useUser";
import { getCartItemKey, useStore } from "apps/user-ui/src/store";
import type { Product } from "apps/user-ui/src/store";

const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

const CartPage = () => {
  const { user } = useUser();
  const location = useLocationTracking();
  const deviceInfo = useDeviceTracking();
  const cart = useStore((state) => state.cart);
  const removeFromCart = useStore((state) => state.removeFromCart);
  const updateCartQuantity = useStore((state) => state.updateCartQuantity);
  const [itemToRemove, setItemToRemove] = useState<Product | null>(null);
  const closeRemoveDialog = useCallback(() => setItemToRemove(null), []);
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [checkoutError, setCheckoutError] = useState("");

  // Checkout runs on the server's cart: copy this one there first. Guests
  // sign in first and come back.
  const proceedToCheckout = async () => {
    if (!user) {
      router.push("/login?next=/cart");
      return;
    }
    setLoading(true);
    setCheckoutError("");
    try {
      await syncCartToServer(cart);
      router.push("/checkout");
    } catch (error: any) {
      setCheckoutError(
        error?.response?.data?.error?.message ??
          "Could not prepare checkout, please try again.",
      );
      setLoading(false);
    }
  };

  const itemCount = cart.reduce(
    (total, item) => total + (item.quantity ?? 1),
    0,
  );
  const subtotal = cart.reduce(
    (total, item) =>
      total + Number(item.sale_price ?? item.price ?? 0) * (item.quantity ?? 1),
    0,
  );
  const totalSavings = cart.reduce(
    (total, item) =>
      total +
      Math.max(
        0,
        Number(item.regular_price ?? item.price ?? 0) -
          Number(item.sale_price ?? item.price ?? 0),
      ) *
        (item.quantity ?? 1),
    0,
  );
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
            <p className="text-sm font-semibold uppercase tracking-[0.12em] text-blue-700">
              Your bag
            </p>
            <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-950 sm:text-4xl">
              Shopping cart
            </h1>
          </div>
          <p className="pb-1 text-sm text-slate-600">
            {itemCount} {itemCount === 1 ? "item" : "items"}
          </p>
        </div>

        {cart.length === 0 ? (
          <section className="mt-8 rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center shadow-sm">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-blue-50 text-blue-700">
              <ShoppingBag size={26} aria-hidden="true" />
            </span>
            <h2 className="mt-5 text-xl font-semibold text-slate-900">
              Your cart is waiting
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-600">
              Browse the shop and add something you love. Your selected items
              will be ready for you here.
            </p>
            <Link
              href="/"
              className="mt-6 inline-flex min-h-11 items-center justify-center rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              Explore products
            </Link>
          </section>
        ) : (
          <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
            <section
              aria-label="Items in your cart"
              className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
            >
              <ul className="divide-y divide-slate-200">
                {cart.map((item) => {
                  const price = Number(item.sale_price ?? item.price ?? 0);
                  const quantity = item.quantity ?? 1;
                  const imageUrl = item.images?.[0]?.url ?? item.image;
                  const hasStockLimit = typeof item.stock === "number";
                  const regularPrice = Number(
                    item.regular_price ?? item.price ?? price,
                  );
                  const isDiscounted = regularPrice > price;
                  const itemSavings =
                    Math.max(0, regularPrice - price) * quantity;
                  const selectedVariants = [
                    item.selectedOptions?.color &&
                      `Color: ${item.selectedOptions.color}`,
                    item.selectedOptions?.size &&
                      `Size: ${item.selectedOptions.size}`,
                  ].filter(Boolean);
                  const cartItemKey = item.cartKey ?? getCartItemKey(item);
                  const otherVariantQuantity = cart
                    .filter((cartItem) => cartItem.id === item.id)
                    .filter(
                      (cartItem) =>
                        (cartItem.cartKey ?? getCartItemKey(cartItem)) !==
                        cartItemKey,
                    )
                    .reduce(
                      (total, cartItem) => total + (cartItem.quantity ?? 0),
                      0,
                    );
                  const maxLineQuantity = hasStockLimit
                    ? Math.max(0, (item.stock ?? 0) - otherVariantQuantity)
                    : Number.POSITIVE_INFINITY;

                  return (
                    <li
                      key={cartItemKey}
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
                          {selectedVariants.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {selectedVariants.map((variant) => (
                                <span
                                  key={variant}
                                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700"
                                >
                                  {variant}
                                </span>
                              ))}
                            </div>
                          )}
                          <p
                            className={`mt-2 text-xs font-medium ${
                              (item.stock ?? 0) <= 0
                                ? "text-red-600"
                                : "text-emerald-700"
                            }`}
                          >
                            {hasStockLimit
                              ? (item.stock ?? 0) <= 0
                                ? "Out of stock"
                                : `${item.stock} in stock`
                              : "Stock availability may change"}
                          </p>
                          <div className="mt-2 sm:hidden">
                            <p className="font-semibold text-slate-900">
                              {currency.format(price * quantity)}
                              {isDiscounted && (
                                <span className="ml-2 text-sm font-normal text-slate-500 line-through">
                                  {currency.format(regularPrice * quantity)}
                                </span>
                              )}
                            </p>
                            {itemSavings > 0 && (
                              <p className="mt-0.5 text-xs font-medium text-emerald-700">
                                You save {currency.format(itemSavings)}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-4 sm:justify-end">
                        <div className="flex h-11 items-center rounded-lg border border-slate-300">
                          <button
                            type="button"
                            aria-label={`Decrease ${item.title ?? "product"} quantity`}
                            disabled={quantity <= 1}
                            className="flex h-10 w-10 items-center justify-center rounded-l-lg text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                            onClick={() =>
                              updateCartQuantity(cartItemKey, quantity - 1)
                            }
                          >
                            <Minus size={16} aria-hidden="true" />
                          </button>
                          <span
                            aria-live="polite"
                            className="min-w-9 text-center text-sm font-semibold text-slate-900"
                          >
                            {quantity}
                          </span>
                          <button
                            type="button"
                            aria-label={`Increase ${item.title ?? "product"} quantity`}
                            disabled={quantity >= maxLineQuantity}
                            className="flex h-10 w-10 items-center justify-center rounded-r-lg text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                            onClick={() =>
                              updateCartQuantity(cartItemKey, quantity + 1)
                            }
                          >
                            <Plus size={16} aria-hidden="true" />
                          </button>
                        </div>

                        <div className="hidden min-w-28 text-right sm:block">
                          <p className="font-semibold text-slate-900">
                            {currency.format(price * quantity)}
                          </p>
                          {isDiscounted && (
                            <p className="mt-0.5 text-xs text-slate-500 line-through">
                              {currency.format(regularPrice * quantity)}
                            </p>
                          )}
                          {itemSavings > 0 && (
                            <p className="mt-0.5 text-xs font-medium text-emerald-700">
                              Save {currency.format(itemSavings)}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          aria-label={`Remove ${item.title ?? "product"} from cart`}
                          className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 transition hover:bg-red-50 hover:text-red-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600"
                          onClick={() =>
                            setItemToRemove({ ...item, cartKey: cartItemKey })
                          }
                        >
                          <Trash2 size={19} aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>

            <aside className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <h2 className="text-lg font-semibold text-slate-900">
                Order summary
              </h2>
              <div className="mt-5 flex justify-between gap-4 text-sm text-slate-600">
                <span>Subtotal ({itemCount} items)</span>
                <span className="font-semibold text-slate-900">
                  {currency.format(subtotal)}
                </span>
              </div>
              {totalSavings > 0 && (
                <div className="mt-3 flex justify-between gap-4 text-sm font-medium text-emerald-700">
                  <span>You save</span>
                  <span>-{currency.format(totalSavings)}</span>
                </div>
              )}
              <p className="mt-3 text-xs leading-5 text-slate-500">
                Shipping and taxes will be calculated at checkout.
              </p>
              <div className="my-5 border-t border-slate-200" />
              <div className="flex justify-between gap-4 text-base font-semibold text-slate-900">
                <span>Estimated total</span>
                <span>{currency.format(subtotal)}</span>
              </div>
              <p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">
                Review your quantities and stock availability before placing
                your order.
              </p>

              <button
                type="button"
                disabled={loading}
                onClick={proceedToCheckout}
                className="mt-5 min-h-12 w-full rounded-lg bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {loading && <Loader2 className="h-5 w-5 animate-spin" />}
                {loading ? "Preparing checkout..." : "Proceed to Checkout"}
              </button>
              {checkoutError && (
                <p role="alert" className="mt-3 text-sm text-red-600">
                  {checkoutError}
                </p>
              )}
            </aside>
          </div>
        )}

        {itemToRemove && (
          <ProductActionDialog
            mode="remove-from-cart"
            productName={itemToRemove.title ?? "this product"}
            stock={itemToRemove.stock ?? 0}
            onClose={closeRemoveDialog}
            onConfirm={() =>
              removeFromCart(
                itemToRemove.cartKey ?? getCartItemKey(itemToRemove),
                user,
                location,
                deviceInfo,
              )
            }
          />
        )}
      </div>
    </main>
  );
};

export default CartPage;
