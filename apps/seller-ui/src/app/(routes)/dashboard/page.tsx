"use client";

import { Loader2, Radio } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import useSeller from "apps/seller-ui/src/hooks/useSeller";
import { formatCents } from "apps/seller-ui/src/lib/money";
import { useRealtime } from "apps/seller-ui/src/lib/realtime";
import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";

// The vendor's live dashboard. Numbers come from realtime-service: a
// snapshot of recent days on connect, then the shop's new daily totals
// after every order event, and a feed of order activity. Nothing polls.

type DayStats = {
  day: string;
  ordersPlaced: number;
  unitsOrdered: number;
  grossCents: number;
  ordersPaid: number;
  revenueCents: number;
  ordersCancelled: number;
};
type Activity = {
  kind: "placed" | "paid" | "cancelled" | "status";
  orderId: string;
  shopOrderId?: string;
  totalCents?: number;
  status?: string;
  at: string;
};

const today = () => new Date().toISOString().slice(0, 10);

const lastDays = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    new Date(Date.now() - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10),
  );

const Dashboard = () => {
  const { seller, isLoading } = useSeller();
  const [days, setDays] = useState<Record<string, DayStats>>({});
  const [feed, setFeed] = useState<Activity[]>([]);
  const [live, setLive] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");

  useRealtime<{ days: DayStats[] }>("shop:snapshot", ({ days }) => {
    setDays(Object.fromEntries(days.map((d) => [d.day, d])));
    setLive(true);
  });
  // Absolute totals for one day: replace, never add, so a message
  // delivered twice cannot double count.
  useRealtime<DayStats>("shop:stats", (stats) =>
    setDays((current) => ({ ...current, [stats.day]: stats })),
  );
  useRealtime<Activity>("shop:order", (activity) =>
    setFeed((current) => [activity, ...current].slice(0, 20)),
  );

  const connectStripe = async () => {
    setConnecting(true);
    setError("");
    try {
      const res = await axiosInstance.post(
        "/api/v1/sellers/me/stripe-onboarding-link",
      );
      window.location.href = res.data.data.url;
    } catch (e: any) {
      setError(e?.response?.data?.error?.message ?? "Could not reach Stripe");
      setConnecting(false);
    }
  };

  if (isLoading) {
    return <Loader2 className="m-8 h-6 w-6 animate-spin text-white" />;
  }
  const t = days[today()];
  const week = lastDays(7);
  const maxRevenue = Math.max(1, ...week.map((d) => days[d]?.revenueCents ?? 0));

  return (
    <div className="space-y-6 p-8 text-white">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">
          {seller?.shop?.name ?? "Your shop"}
        </h1>
        <span className="flex items-center gap-2 text-sm text-slate-400">
          <Radio size={14} className={live ? "text-emerald-400" : ""} />
          {live ? "Live" : "Connecting…"}
        </span>
      </div>

      {seller && !seller.stripeConnected && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
          <p className="text-sm text-amber-200">
            Connect a Stripe account to receive your share of each sale.
            Until then the platform holds it for you.
          </p>
          <button
            onClick={connectStripe}
            disabled={connecting}
            className="rounded-lg bg-[#635bff] px-4 py-2 text-sm font-semibold hover:opacity-90 disabled:opacity-50"
          >
            {connecting ? "Opening Stripe…" : "Connect Stripe"}
          </button>
          {error && <p className="w-full text-sm text-red-400">{error}</p>}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Revenue today (paid)" value={formatCents(t?.revenueCents ?? 0)} />
        <Kpi label="Orders paid today" value={String(t?.ordersPaid ?? 0)} />
        <Kpi
          label="Orders placed today"
          value={String(t?.ordersPlaced ?? 0)}
          hint={`${t?.unitsOrdered ?? 0} units, ${formatCents(t?.grossCents ?? 0)}`}
        />
        <Kpi label="Cancelled today" value={String(t?.ordersCancelled ?? 0)} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <section className="rounded-xl border border-slate-800 p-5">
          <h2 className="mb-4 text-sm font-semibold text-slate-300">
            Paid revenue, last 7 days (UTC)
          </h2>
          <div className="flex h-48 items-end gap-3">
            {week.map((d) => {
              const cents = days[d]?.revenueCents ?? 0;
              return (
                <div key={d} className="flex flex-1 flex-col items-center gap-2">
                  <span className="text-[10px] text-slate-400">
                    {cents ? formatCents(cents) : ""}
                  </span>
                  <div
                    className="w-full rounded-t bg-blue-500 transition-all duration-500"
                    style={{ height: `${Math.max(2, (cents / maxRevenue) * 140)}px` }}
                  />
                  <span className="text-[10px] text-slate-500">{d.slice(5)}</span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="rounded-xl border border-slate-800 p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-300">Live orders</h2>
            <Link href="/dashboard/orders" className="text-xs text-blue-400 hover:underline">
              All orders
            </Link>
          </div>
          {feed.length === 0 && (
            <p className="text-sm text-slate-500">
              New orders appear here as they happen.
            </p>
          )}
          <ul className="space-y-2 text-sm">
            {feed.map((a, i) => (
              <li key={`${a.orderId}-${a.kind}-${i}`} className="flex justify-between gap-3">
                <span>
                  <span className={kindColor[a.kind]}>{label(a)}</span>{" "}
                  <span className="font-mono text-xs text-slate-500">
                    #{a.orderId.slice(-6).toUpperCase()}
                  </span>
                </span>
                <span className="text-slate-400">
                  {a.totalCents !== undefined ? formatCents(a.totalCents) : ""}{" "}
                  {new Date(a.at).toLocaleTimeString()}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
};

const kindColor: Record<Activity["kind"], string> = {
  placed: "text-amber-300",
  paid: "text-emerald-400",
  cancelled: "text-slate-400",
  status: "text-blue-300",
};
const label = (a: Activity) =>
  a.kind === "status" ? (a.status ?? "Updated") : a.kind[0].toUpperCase() + a.kind.slice(1);

const Kpi = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <div className="rounded-xl border border-slate-800 p-4">
    <p className="text-xs text-slate-400">{label}</p>
    <p className="mt-1 text-2xl font-semibold">{value}</p>
    {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
  </div>
);

export default Dashboard;
