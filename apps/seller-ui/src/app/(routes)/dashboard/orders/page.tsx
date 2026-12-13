"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { formatCents } from "apps/seller-ui/src/lib/money";
import { useRealtime } from "apps/seller-ui/src/lib/realtime";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";

// The shop's part of each order. A vendor ships its own items: PAID ->
// SHIPPED -> DELIVERED, independently of the other vendors in the order.

type ShopOrder = {
  id: string;
  orderId: string;
  status: string;
  totalCents: number;
  createdAt: string;
  items: { productId: string; title: string; quantity: number }[];
  order: {
    shippingAddress: { name: string; city: string; country: string };
  };
};

const statuses = ["", "PENDING", "PAID", "SHIPPED", "DELIVERED", "CANCELLED"];

const statusColor: Record<string, string> = {
  PENDING: "text-amber-300",
  PAID: "text-emerald-400",
  SHIPPED: "text-blue-300",
  DELIVERED: "text-slate-300",
  CANCELLED: "text-slate-500",
};

const OrdersPage = () => {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const orders = useQuery<{
    data: ShopOrder[];
    pagination: { totalPages: number; total: number };
  }>({
    queryKey: ["shop-orders", status, page],
    queryFn: async () =>
      (
        await axiosInstance.get(
          `/api/v1/sellers/me/orders?page=${page}&limit=20${status ? `&status=${status}` : ""}`,
        )
      ).data,
  });
  // New and changed orders are pushed; refresh the list when one arrives.
  useRealtime("shop:order", () =>
    queryClient.invalidateQueries({ queryKey: ["shop-orders"] }),
  );

  const advance = async (id: string, to: "SHIPPED" | "DELIVERED") => {
    setError("");
    try {
      await axiosInstance.patch(`/api/v1/sellers/me/orders/${id}`, { status: to });
      await queryClient.invalidateQueries({ queryKey: ["shop-orders"] });
    } catch (e: any) {
      setError(e?.response?.data?.error?.message ?? "Update failed");
    }
  };

  const totalPages = orders.data?.pagination.totalPages ?? 1;
  return (
    <div className="space-y-4 p-8 text-white">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Orders</h1>
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-sm"
        >
          {statuses.map((s) => (
            <option key={s} value={s}>
              {s || "All statuses"}
            </option>
          ))}
        </select>
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}
      {orders.isLoading && <Loader2 className="h-5 w-5 animate-spin" />}
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase text-slate-400">
          <tr>
            <th className="py-2">Order</th>
            <th>Placed</th>
            <th>Items</th>
            <th>Ship to</th>
            <th>Total</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800">
          {orders.data?.data.map((o) => (
            <tr key={o.id} className="align-top">
              <td className="py-2 font-mono text-xs">
                #{o.orderId.slice(-8).toUpperCase()}
              </td>
              <td>{new Date(o.createdAt).toLocaleString()}</td>
              <td>
                {o.items.map((i) => (
                  <div key={i.productId}>
                    {i.title} × {i.quantity}
                  </div>
                ))}
              </td>
              <td>
                {o.order.shippingAddress.name}, {o.order.shippingAddress.city}{" "}
                {o.order.shippingAddress.country}
              </td>
              <td>{formatCents(o.totalCents)}</td>
              <td className={statusColor[o.status] ?? ""}>{o.status}</td>
              <td className="text-right">
                {o.status === "PAID" && (
                  <button
                    onClick={() => advance(o.id, "SHIPPED")}
                    className="rounded bg-blue-600 px-3 py-1 text-xs hover:bg-blue-700"
                  >
                    Mark shipped
                  </button>
                )}
                {o.status === "SHIPPED" && (
                  <button
                    onClick={() => advance(o.id, "DELIVERED")}
                    className="rounded bg-emerald-600 px-3 py-1 text-xs hover:bg-emerald-700"
                  >
                    Mark delivered
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {orders.data?.data.length === 0 && (
        <p className="text-sm text-slate-500">No orders yet.</p>
      )}
      {totalPages > 1 && (
        <div className="flex items-center gap-3 text-sm">
          <button
            className="rounded border border-slate-700 px-3 py-1 disabled:opacity-40"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous
          </button>
          <span>
            Page {page} of {totalPages}
          </span>
          <button
            className="rounded border border-slate-700 px-3 py-1 disabled:opacity-40"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
};

export default OrdersPage;
