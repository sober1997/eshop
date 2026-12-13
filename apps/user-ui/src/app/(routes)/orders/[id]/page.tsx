"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Radio } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import useUser from "apps/user-ui/src/hooks/useUser";
import { formatCents } from "apps/user-ui/src/lib/money";
import { useRealtime } from "apps/user-ui/src/lib/realtime";
import StatusBadge from "apps/user-ui/src/shared/components/orders/status-badge";
import PayForOrder from "apps/user-ui/src/shared/components/payment/pay-for-order";
import axiosInstance from "apps/user-ui/src/utils/axiosInstance";

type Item = {
  productId: string;
  title: string;
  slug: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
};
type Order = {
  id: string;
  status: string;
  currency: string;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  expiresAt: string;
  createdAt: string;
  shippingAddress: {
    name: string;
    line1: string;
    line2: string | null;
    city: string;
    postalCode: string;
    country: string;
  };
  history: { status: string; at: string; by: string; reason?: string | null }[];
  shopOrders: {
    id: string;
    status: string;
    shop: { name: string };
    items: Item[];
    totalCents: number;
  }[];
};

const OrderPage = () => {
  const { id } = useParams<{ id: string }>();
  const { user } = useUser();
  const queryClient = useQueryClient();
  const [paying, setPaying] = useState(false);
  const [notice, setNotice] = useState("");
  const [cancelling, setCancelling] = useState(false);

  const order = useQuery<Order>({
    queryKey: ["order", id],
    queryFn: async () => (await axiosInstance.get(`/api/v1/orders/${id}`)).data.data,
    enabled: Boolean(user),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["order", id] });

  // Pushed by realtime-service when this order changes (paid, shipped...).
  useRealtime<{ orderId: string; status: string }>(
    "order:updated",
    (update) => {
      if (update.orderId !== id) return;
      setNotice(`Status updated: ${update.status}`);
      setPaying(false);
      refresh();
    },
    Boolean(user),
  );
  useRealtime<{ orderId: string; reason: string }>(
    "payment:failed",
    (failure) => {
      if (failure.orderId === id) setNotice(`Payment failed: ${failure.reason}`);
    },
    Boolean(user),
  );

  const cancel = async () => {
    setCancelling(true);
    try {
      await axiosInstance.post(`/api/v1/orders/${id}/cancel`, {});
      await refresh();
    } catch (e: any) {
      setNotice(e?.response?.data?.error?.message ?? "Could not cancel");
    } finally {
      setCancelling(false);
    }
  };

  if (order.isLoading || !order.data) {
    return (
      <main className="flex min-h-[50vh] items-center justify-center">
        {order.isError ? (
          <p className="text-slate-600">Order not found.</p>
        ) : (
          <Loader2 className="h-6 w-6 animate-spin" />
        )}
      </main>
    );
  }
  const o = order.data;
  const a = o.shippingAddress;

  return (
    <main className="min-h-[65vh] bg-slate-50 py-10">
      <div className="mx-auto w-[92%] max-w-4xl space-y-6">
        <Link href="/orders" className="text-sm text-slate-600 hover:underline">
          ← All orders
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-slate-900">
            Order #{o.id.slice(-8).toUpperCase()}
          </h1>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Radio size={14} className="text-emerald-600" /> Live
            <StatusBadge status={o.status} />
          </div>
        </div>
        {notice && (
          <p role="status" className="rounded-lg bg-blue-50 p-3 text-sm text-blue-800">
            {notice}
          </p>
        )}

        {o.status === "PENDING" && (
          <section className="rounded-2xl border border-amber-200 bg-white p-6">
            <p className="text-sm text-slate-700">
              Awaiting payment. Unpaid orders are cancelled at{" "}
              {new Date(o.expiresAt).toLocaleTimeString()}.
            </p>
            {paying ? (
              <div className="mt-4">
                <PayForOrder
                  orderId={o.id}
                  onPaid={() => setNotice("Payment submitted, confirming…")}
                />
              </div>
            ) : (
              <div className="mt-4 flex gap-3">
                <button
                  onClick={() => setPaying(true)}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                >
                  Pay {formatCents(o.totalCents, o.currency)}
                </button>
                <button
                  onClick={cancel}
                  disabled={cancelling}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50"
                >
                  Cancel order
                </button>
              </div>
            )}
          </section>
        )}

        {o.shopOrders.map((s) => (
          <section key={s.id} className="rounded-2xl border border-slate-200 bg-white p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-slate-900">{s.shop.name}</h2>
              <StatusBadge status={s.status} />
            </div>
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {s.items.map((i) => (
                <li key={i.productId} className="flex justify-between py-2">
                  <Link href={`/product/${i.slug}`} className="hover:underline">
                    {i.title} × {i.quantity}
                  </Link>
                  <span>{formatCents(i.totalCents, o.currency)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}

        <section className="grid gap-6 rounded-2xl border border-slate-200 bg-white p-6 sm:grid-cols-2">
          <div className="text-sm text-slate-700">
            <h2 className="mb-2 font-semibold text-slate-900">Ship to</h2>
            <p>{a.name}</p>
            <p>{a.line1}</p>
            {a.line2 && <p>{a.line2}</p>}
            <p>
              {a.city} {a.postalCode}, {a.country}
            </p>
          </div>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span>{formatCents(o.subtotalCents, o.currency)}</span>
            </div>
            {o.discountCents > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Discount</span>
                <span>-{formatCents(o.discountCents, o.currency)}</span>
              </div>
            )}
            <div className="flex justify-between border-t pt-2 font-semibold">
              <span>Total</span>
              <span>{formatCents(o.totalCents, o.currency)}</span>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="mb-3 font-semibold text-slate-900">History</h2>
          <ol className="space-y-1 text-sm text-slate-700">
            {o.history.map((h, i) => (
              <li key={i}>
                {new Date(h.at).toLocaleString()}: <strong>{h.status}</strong>
                {h.reason ? ` (${h.reason})` : ""}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </main>
  );
};

export default OrderPage;
