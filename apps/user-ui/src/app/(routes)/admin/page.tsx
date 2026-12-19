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

// Operators' view: every order (live), every product, sales by category.
// The API enforces the admin role; this page only hides itself.

type Tab = "orders" | "products" | "report";

const AdminPage = () => {
  const { user, isLoading } = useUser();
  const [tab, setTab] = useState<Tab>("orders");

  if (isLoading) return null;
  if (user?.role !== "admin") {
    return (
      <p className="py-20 text-center text-slate-600">
        This page is for administrators.
      </p>
    );
  }
  return (
    <main className="min-h-[65vh] bg-slate-50 py-10">
      <div className="mx-auto w-[94%] max-w-6xl">
        <h1 className="text-3xl font-bold text-slate-900">Admin</h1>
        <nav className="mt-4 flex gap-2">
          {(["orders", "products", "report"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded-lg px-4 py-2 text-sm font-medium ${
                tab === t
                  ? "bg-slate-900 text-white"
                  : "bg-white text-slate-700 hover:bg-slate-100"
              }`}
            >
              {{ orders: "Orders", products: "Products", report: "Sales by category" }[t]}
            </button>
          ))}
        </nav>
        <div className="mt-6">
          {tab === "orders" && <Orders />}
          {tab === "products" && <Products />}
          {tab === "report" && <Report />}
        </div>
      </div>
    </main>
  );
};

type AdminOrder = {
  id: string;
  status: string;
  totalCents: number;
  currency: string;
  createdAt: string;
  shopOrders: { id: string; status: string; shop: { name: string } }[];
};

const statuses = ["", "PENDING", "PAID", "SHIPPED", "DELIVERED", "CANCELLED"];

const Orders = () => {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const orders = useQuery<{
    data: AdminOrder[];
    pagination: { totalPages: number };
  }>({
    queryKey: ["admin-orders", status, page],
    queryFn: async () =>
      (
        await axiosInstance.get(
          `/api/v1/admin/orders?page=${page}&limit=20${status ? `&status=${status}` : ""}`,
        )
      ).data,
  });
  // Admins are in the "admins" room: every order change is pushed.
  useRealtime("order:updated", () =>
    queryClient.invalidateQueries({ queryKey: ["admin-orders"] }),
  );

  const advance = async (shopOrderId: string, to: "SHIPPED" | "DELIVERED") => {
    setError("");
    try {
      await axiosInstance.patch(`/api/v1/admin/shop-orders/${shopOrderId}`, {
        status: to,
      });
      await queryClient.invalidateQueries({ queryKey: ["admin-orders"] });
    } catch (e: any) {
      setError(e?.response?.data?.error?.message ?? "Update failed");
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex items-center gap-3">
        <label className="text-sm text-slate-700">
          Status{" "}
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="ml-1 rounded border border-slate-300 px-2 py-1"
          >
            {statuses.map((s) => (
              <option key={s} value={s}>
                {s || "All"}
              </option>
            ))}
          </select>
        </label>
        {orders.isFetching && <Loader2 className="h-4 w-4 animate-spin" />}
      </div>
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      <table className="mt-4 w-full text-left text-sm">
        <thead className="text-xs uppercase text-slate-500">
          <tr>
            <th className="py-2">Order</th>
            <th>Placed</th>
            <th>Total</th>
            <th>Status</th>
            <th>Vendors (fulfilment)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {orders.data?.data.map((o) => (
            <tr key={o.id} className="align-top">
              <td className="py-2 font-mono text-xs">
                {o.id.slice(-8).toUpperCase()}
              </td>
              <td>{new Date(o.createdAt).toLocaleString()}</td>
              <td>{formatCents(o.totalCents, o.currency)}</td>
              <td>
                <StatusBadge status={o.status} />
              </td>
              <td className="space-y-1 py-2">
                {o.shopOrders.map((s) => (
                  <div key={s.id} className="flex items-center gap-2">
                    <span className="w-32 truncate">{s.shop.name}</span>
                    <StatusBadge status={s.status} />
                    {s.status === "PAID" && (
                      <button
                        className="text-xs text-blue-700 underline"
                        onClick={() => advance(s.id, "SHIPPED")}
                      >
                        Mark shipped
                      </button>
                    )}
                    {s.status === "SHIPPED" && (
                      <button
                        className="text-xs text-blue-700 underline"
                        onClick={() => advance(s.id, "DELIVERED")}
                      >
                        Mark delivered
                      </button>
                    )}
                  </div>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pager
        page={page}
        totalPages={orders.data?.pagination.totalPages ?? 1}
        onChange={setPage}
      />
    </section>
  );
};

type AdminProduct = {
  id: string;
  title: string;
  slug: string;
  sale_price: number;
  stock: number;
  isDeleted: boolean;
  Shop?: { name?: string } | null;
};

const Products = () => {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const queryClient = useQueryClient();
  const products = useQuery<{
    data: AdminProduct[];
    pagination: { totalPages: number };
  }>({
    queryKey: ["admin-products", page, search],
    queryFn: async () =>
      (
        await axiosInstance.get(
          `/api/v1/admin/products?deleted=all&page=${page}&limit=20${
            search ? `&q=${encodeURIComponent(search)}` : ""
          }`,
        )
      ).data,
  });
  const toggle = async (p: AdminProduct) => {
    if (p.isDeleted) await axiosInstance.post(`/api/v1/products/${p.id}/restore`, {});
    else await axiosInstance.delete(`/api/v1/products/${p.id}`);
    await queryClient.invalidateQueries({ queryKey: ["admin-products"] });
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <input
        placeholder="Search products"
        defaultValue={search}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            setSearch((e.target as HTMLInputElement).value);
            setPage(1);
          }
        }}
        className="w-64 rounded border border-slate-300 px-3 py-1.5 text-sm"
      />
      <table className="mt-4 w-full text-left text-sm">
        <thead className="text-xs uppercase text-slate-500">
          <tr>
            <th className="py-2">Product</th>
            <th>Shop</th>
            <th>Price</th>
            <th>Stock</th>
            <th />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {products.data?.data.map((p) => (
            <tr key={p.id} className={p.isDeleted ? "text-slate-400" : ""}>
              <td className="py-2">
                <Link href={`/product/${p.slug}`} className="hover:underline">
                  {p.title}
                </Link>
              </td>
              <td>{p.Shop?.name ?? ""}</td>
              <td>${p.sale_price.toFixed(2)}</td>
              <td>{p.stock}</td>
              <td className="text-right">
                <button
                  onClick={() => toggle(p)}
                  className="text-xs text-blue-700 underline"
                >
                  {p.isDeleted ? "Restore" : "Delete"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pager
        page={page}
        totalPages={products.data?.pagination.totalPages ?? 1}
        onChange={setPage}
      />
    </section>
  );
};

type ReportRow = {
  category: string;
  revenueCents: number;
  units: number;
  orderCount: number;
};

const Report = () => {
  const report = useQuery<ReportRow[]>({
    queryKey: ["sales-by-category"],
    queryFn: async () =>
      (await axiosInstance.get("/api/v1/admin/reports/sales-by-category")).data
        .data,
  });
  const max = Math.max(1, ...(report.data ?? []).map((r) => r.revenueCents));
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <p className="text-sm text-slate-600">
        Paid sales in the last 30 days (MongoDB aggregation over shop orders).
      </p>
      {report.isLoading && <Loader2 className="mt-4 h-5 w-5 animate-spin" />}
      <ul className="mt-4 space-y-3">
        {report.data?.map((r) => (
          <li key={r.category} className="text-sm">
            <div className="flex justify-between">
              <span className="font-medium">{r.category}</span>
              <span>
                {formatCents(r.revenueCents)} · {r.units} units · {r.orderCount}{" "}
                orders
              </span>
            </div>
            <div className="mt-1 h-2 rounded bg-slate-100">
              <div
                className="h-2 rounded bg-blue-600"
                style={{ width: `${(r.revenueCents / max) * 100}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
};

const Pager = ({
  page,
  totalPages,
  onChange,
}: {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
}) =>
  totalPages > 1 ? (
    <div className="mt-4 flex items-center gap-3 text-sm">
      <button
        className="rounded border px-3 py-1 disabled:opacity-40"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        Previous
      </button>
      <span>
        Page {page} of {totalPages}
      </span>
      <button
        className="rounded border px-3 py-1 disabled:opacity-40"
        disabled={page >= totalPages}
        onClick={() => onChange(page + 1)}
      >
        Next
      </button>
    </div>
  ) : null;

export default AdminPage;
