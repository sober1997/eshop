"use client";

import { useQuery } from "@tanstack/react-query";
import { Loader2, Lock } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import useUser from "apps/user-ui/src/hooks/useUser";
import { formatCents } from "apps/user-ui/src/lib/money";
import PayForOrder from "apps/user-ui/src/shared/components/payment/pay-for-order";
import { useStore } from "apps/user-ui/src/store";
import axiosInstance from "apps/user-ui/src/utils/axiosInstance";

type CartLine = {
  productId: string;
  quantity: number;
  product: { title: string; unitPriceCents: number; shopName: string } | null;
  lineTotalCents: number;
  problem: "UNAVAILABLE" | "INSUFFICIENT_STOCK" | null;
};
type Cart = {
  lines: CartLine[];
  itemCount: number;
  subtotalCents: number;
  canCheckout: boolean;
};
type Order = { id: string; totalCents: number; currency: string };

const apiError = (error: any, fallback: string) =>
  error?.response?.data?.error?.message ?? fallback;

const input =
  "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

const CheckoutPage = () => {
  const { user, isLoading: userLoading } = useUser();
  const router = useRouter();
  // One key per checkout attempt, reused if the request is retried: the
  // server then returns the same order instead of placing a second one.
  const orderKey = useRef(crypto.randomUUID());
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState("");
  const [placing, setPlacing] = useState(false);

  const cart = useQuery<Cart>({
    queryKey: ["server-cart"],
    queryFn: async () => (await axiosInstance.get("/api/v1/cart")).data.data,
    enabled: Boolean(user) && !order,
  });

  const placeOrder = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) =>
      String(form.get(name) ?? "").trim() || undefined;
    setPlacing(true);
    setError("");
    try {
      const placed = await axiosInstance.post(
        "/api/v1/orders",
        {
          shippingAddress: {
            name: field("name"),
            line1: field("line1"),
            line2: field("line2"),
            city: field("city"),
            postalCode: field("postalCode"),
            country: field("country"),
            phone: field("phone"),
          },
          couponCode: field("coupon"),
        },
        { headers: { "Idempotency-Key": orderKey.current } },
      );
      const newOrder: Order = placed.data.data;
      setOrder(newOrder);
      // The order holds the items now; the browser cart is done.
      useStore.setState({ cart: [] });
    } catch (e) {
      setError(apiError(e, "Could not place the order, please try again."));
    } finally {
      setPlacing(false);
    }
  };

  if (userLoading) return <Centered>Loading…</Centered>;
  if (!user) {
    return (
      <Centered>
        <Link className="text-blue-700 underline" href="/login">
          Sign in
        </Link>{" "}
        to check out.
      </Centered>
    );
  }

  return (
    <main className="min-h-[65vh] bg-slate-50 py-10">
      <div className="mx-auto grid w-[92%] max-w-5xl gap-6 lg:grid-cols-[1fr_360px]">
        <section className="rounded-2xl border border-slate-200 bg-white p-6">
          {!order ? (
            <form onSubmit={placeOrder} className="space-y-4">
              <h1 className="text-2xl font-bold text-slate-900">Shipping</h1>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Full name" name="name" required />
                <Field label="Phone" name="phone" />
                <Field
                  label="Address"
                  name="line1"
                  required
                  className="sm:col-span-2"
                />
                <Field
                  label="Apartment, suite (optional)"
                  name="line2"
                  className="sm:col-span-2"
                />
                <Field label="City" name="city" required />
                <Field label="Postal code" name="postalCode" required />
                <Field
                  label="Country (2 letters)"
                  name="country"
                  required
                  defaultValue="US"
                  maxLength={2}
                />
                <Field label="Coupon code (optional)" name="coupon" />
              </div>
              {error && (
                <p role="alert" className="text-sm text-red-600">
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={placing || !cart.data?.canCheckout}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:bg-slate-300"
              >
                {placing && <Loader2 className="h-4 w-4 animate-spin" />}
                Place order
              </button>
              <p className="text-xs text-slate-500">
                Stock is reserved when you place the order. Unpaid orders
                are cancelled after 30 minutes.
              </p>
            </form>
          ) : (
            <div className="space-y-4">
              <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
                <Lock size={20} /> Payment
              </h1>
              <p className="text-sm text-slate-600">
                Order placed. Pay {formatCents(order.totalCents, order.currency)}{" "}
                to confirm it.
              </p>
              <PayForOrder
                orderId={order.id}
                onPaid={() => router.push(`/orders/${order.id}`)}
              />
              <p className="text-xs text-slate-500">
                You can also pay later from{" "}
                <Link className="underline" href={`/orders/${order.id}`}>
                  the order page
                </Link>
                .
              </p>
            </div>
          )}
        </section>

        <aside className="h-fit rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">Your cart</h2>
          {cart.isLoading && <Loader2 className="mt-4 h-5 w-5 animate-spin" />}
          <ul className="mt-4 space-y-3">
            {cart.data?.lines.map((line) => (
              <li key={line.productId} className="text-sm">
                <div className="flex justify-between gap-3">
                  <span className="text-slate-800">
                    {line.product?.title ?? "Unavailable product"} ×{" "}
                    {line.quantity}
                  </span>
                  <span className="font-medium">
                    {formatCents(line.lineTotalCents)}
                  </span>
                </div>
                {line.product && (
                  <p className="text-xs text-slate-500">
                    Sold by {line.product.shopName}
                  </p>
                )}
                {line.problem && (
                  <p className="text-xs text-red-600">
                    {line.problem === "UNAVAILABLE"
                      ? "No longer available"
                      : "Not enough stock"}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {cart.data && (
            <div className="mt-4 flex justify-between border-t border-slate-200 pt-4 font-semibold">
              <span>Subtotal</span>
              <span>{formatCents(cart.data.subtotalCents)}</span>
            </div>
          )}
          {cart.data && !cart.data.canCheckout && !order && (
            <p className="mt-3 text-sm text-red-600">
              Fix the items above in your{" "}
              <Link className="underline" href="/cart">
                cart
              </Link>{" "}
              to continue.
            </p>
          )}
        </aside>
      </div>
    </main>
  );
};

const Field = ({
  label,
  className,
  ...props
}: { label: string; className?: string } & React.InputHTMLAttributes<HTMLInputElement>) => (
  <label className={`block text-sm font-medium text-slate-700 ${className ?? ""}`}>
    {label}
    <input className={input} {...props} />
  </label>
);

const Centered = ({ children }: { children: React.ReactNode }) => (
  <main className="flex min-h-[50vh] items-center justify-center text-slate-600">
    <p>{children}</p>
  </main>
);

export default CheckoutPage;
