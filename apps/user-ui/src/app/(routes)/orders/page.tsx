"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import useUser from "apps/user-ui/src/hooks/useUser";
import { formatCents } from "apps/user-ui/src/lib/money";
import { useRealtime } from "apps/user-ui/src/lib/realtime";
import StatusBadge from "apps/user-ui/src/shared/components/orders/status-badge";
import axiosInstance from "apps/user-ui/src/utils/axiosInstance";

type OrderSummary = {
  id: string;
  status: string;
  totalCents: number;
  currency: string;
  itemCount: number;
  createdAt: string;
  shopOrders: { shop: { name: string } }[];
};
type Page = {
  data: OrderSummary[];
  pagination: { page: number; totalPages: number; total: number };
};

const OrdersPage = () => {
  const { user, isLoading } = useUser();
  const [page, setPage] = useState(1);
  const queryClient = useQueryClient();
  const orders = useQuery<Page>({
    queryKey: ["orders", page],
    queryFn: async () =>
      (await axiosInstance.get(`/api/v1/orders?page=${page}&limit=10`)).data,
    enabled: Boolean(user),
  });
  // A status change pushed by the server refreshes the list.
  useRealtime(
    "order:updated",
    () => queryClient.invalidateQueries({ queryKey: ["orders"] }),
    Boolean(user),
  );

  if (isLoading) return null;
  if (!user) {
    return (
      <p className="py-20 text-center text-slate-600">
        <Link className="text-blue-700 underline" href="/login">
          Sign in
        </Link>{" "}
        to see your orders.
      </p>
    );
  }

  return (
    <main className="min-h-[65vh] bg-slate-50 py-10">
      <div className="mx-auto w-[92%] max-w-4xl">
        <h1 className="text-3xl font-bold text-slate-900">Your orders</h1>
        {orders.isLoading && <Loader2 className="mt-6 h-6 w-6 animate-spin" />}
        {orders.data?.data.length === 0 && (
          <p className="mt-6 text-slate-600">No orders yet.</p>
        )}
        <ul className="mt-6 space-y-3">
          {orders.data?.data.map((o) => (
            <li key={o.id}>
              <Link
                href={`/orders/${o.id}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 hover:border-blue-300"
              >
                <div>
                  <p className="font-mono text-xs text-slate-500">
                    #{o.id.slice(-8).toUpperCase()}
                  </p>
                  <p className="text-sm text-slate-700">
                    {new Date(o.createdAt).toLocaleString()} · {o.itemCount}{" "}
                    item(s) from{" "}
                    {o.shopOrders.map((s) => s.shop.name).join(", ")}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-semibold">
                    {formatCents(o.totalCents, o.currency)}
                  </span>
                  <StatusBadge status={o.status} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
        {orders.data && orders.data.pagination.totalPages > 1 && (
          <div className="mt-6 flex items-center gap-3 text-sm">
            <button
              className="rounded border px-3 py-1 disabled:opacity-40"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </button>
            <span>
              Page {page} of {orders.data.pagination.totalPages}
            </span>
            <button
              className="rounded border px-3 py-1 disabled:opacity-40"
              disabled={page >= orders.data.pagination.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </button>
          </div>
        )}
      </div>
    </main>
  );
};

export default OrdersPage;
