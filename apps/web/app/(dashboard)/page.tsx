"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { refundBadge } from "@/lib/refund";
import { useLanguage } from "@/lib/language-context";
import { useShopSettings } from "@/lib/shop-settings-context";
import { useShop } from "@/lib/shop-context";
import { itemRequest } from "@/lib/product-api";
import { partnerRequest } from "@/lib/supplier-api";
import { saleRequest } from "@/lib/sale-api";
import { reportRequest } from "@/lib/report-api";
import { incomeTotals } from "@/lib/income";
import { expenseRequest } from "@/lib/expense-api";
import { purchaseRequest } from "@/lib/purchase-api";
import { listShops, type Shop as ShopInfo } from "@/lib/shop-api";
import { POS_SOLD_EVENT } from "@/lib/pos";
import StatCard from "@/app/components/dashboard/StatCard";
import MobileHome from "@/app/components/mobile/MobileHome";
import PhoneOr from "@/app/components/mobile/PhoneOr";
import HomeSkeleton from "@/app/components/dashboard/HomeSkeleton";
import { useKnownLayout } from "@/lib/layout-hint";
import { HomeReadyProvider } from "@/lib/home-ready";
import { PAYROLL_ROLES } from "@/lib/payroll-api";
import VehicleWatch from "@/app/components/dashboard/VehicleWatch";
import TodayStatus from "@/app/components/dashboard/TodayStatus";
import CarPerformanceChart from "@/app/components/dashboard/CarPerformanceChart";
import StockAlertCircles from "@/app/components/dashboard/StockAlertCircles";
import Stories from "@/app/components/dashboard/Stories";
import AccountantHome from "@/app/components/dashboard/AccountantHome";
import { useCanSeeFinancials, useExpensesOnly, useShowsProfit } from "@/lib/permissions";
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer,
} from "recharts";
import {
  Package, Truck, BarChart3, ShoppingCart, Users, Settings, AlertTriangle, TrendingUp, TrendingDown, Globe, CheckCircle, FileText, Plus, Activity, Receipt, Wallet, HandCoins, DollarSign, ChevronRight,
} from "lucide-react";
import { usePageLoading } from "@/lib/page-load";

// ─── Types ────────────────────────────────────────────────────────────────────
interface StockAlert { id: string; name: string; quantity: number; selling_price: number; cost_price?: number | null; supplier_id?: string | null; }
interface Stats { products: number; partners: number; suppliers: number; sales: number; revenue: number; lowStock: number; outOfStock: number; }
interface DailyRecord { day: string; revenue: number; profit: number; sales_count: number; }
interface RecentSale { id: string; product_name?: string; total_amount: number; quantity: number; profit?: number; created_at?: string; refund_of?: string | null; refunded_quantity?: number; }

// ─── Helpers ──────────────────────────────────────────────────────────────────
/** Longest Home waits for a widget before showing itself anyway. */
const HOME_MAX_WAIT = 10_000;

function toDateStr(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function fmtTime(d: Date) {
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
function fmtMoney(n: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-RW", { style: "currency", currency, maximumFractionDigits: 0 }).format(n);
  } catch {
    return `${Math.round(n).toLocaleString()} ${currency}`;
  }
}
// "Now", "10 min ago", "3 h ago", "2 days ago". A phone clock a little
// behind the server's must not read "-40s ago": anything ahead is "Now".
function timeAgo(d: Date, t: (key: string) => string) {
  const s = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (s < 60)    return t("dash.time_now");
  if (s < 3600)  return t("dash.time_min").replace("{n}", String(Math.floor(s / 60)));
  if (s < 86400) return t("dash.time_hour").replace("{n}", String(Math.floor(s / 3600)));
  const days = Math.floor(s / 86400);
  return days === 1 ? t("dash.time_day") : t("dash.days_ago_n").replace("{n}", String(days));
}
function parseUTC(ts: string | null | undefined): Date {
  if (!ts) return new Date(0);
  const s = ts.endsWith("Z") || ts.includes("+") ? ts : ts + "Z";
  return new Date(s);
}
function shortDay(dateStr: string | null | undefined): string {
  if (!dateStr) return "";
  return parseUTC(dateStr).toLocaleDateString([], { weekday: "short" });
}

function shopPresence(lastSeenAt: string | null, now: Date) {
  if (!lastSeenAt) return { online: false, label: "never_seen", color: "bg-text-faint" };
  const d = parseUTC(lastSeenAt);
  const secs = Math.floor((now.getTime() - d.getTime()) / 1000);
  if (secs < 300)   return { online: true,  label: "online_now",                         color: "bg-success" };
  if (secs < 3600)  return { online: false, label: `${Math.floor(secs / 60)}m ago`,      color: "bg-warning" };
  if (secs < 86400) return { online: false, label: `${Math.floor(secs / 3600)}h ago`,    color: "bg-accent" };
  const days = Math.floor(secs / 86400);
  if (days < 7)     return { online: false, label: `${days}d ago`,                       color: "bg-text-faint" };
  return { online: false, label: d.toLocaleDateString([], { month: "short", day: "numeric" }), color: "bg-text-faint" };
}

const REFRESH_INTERVAL = 60;

// ─── Dashboard cache (localStorage) ──────────────────────────────────────────
const DASH_CACHE_KEY = "hgv_dash_v4"; // v4: figures cover 7 days, not today
const DASH_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

interface DashCache {
  stats: Stats; stockAlerts: StockAlert[]; dailyData: DailyRecord[];
  recentSales: RecentSale[]; yesterdayRevenue: number;
  expenseToday: { total_expenses: number; count: number };
  purchaseCostToday: number; shops: ShopInfo[];
}

function readDashCache(): DashCache | null {
  try {
    const raw = localStorage.getItem(DASH_CACHE_KEY);
    if (!raw) return null;
    const { data, ts } = JSON.parse(raw) as { data: DashCache; ts: number };
    return Date.now() - ts < DASH_CACHE_TTL ? data : null;
  } catch { return null; }
}

function writeDashCache(data: DashCache) {
  try { localStorage.setItem(DASH_CACHE_KEY, JSON.stringify({ data, ts: Date.now() })); } catch {}
}

// ─── Component ────────────────────────────────────────────────────────────────
// Phones get the Android app's Home; wider screens this one. A car company's
// accountant has a Home of their own, on every screen.
export default function DashboardPage() {
  const expensesOnly = useExpensesOnly();
  if (expensesOnly) return <AccountantHome />;
  return <PhoneOr phone={<MobileHome />}><DesktopHome /></PhoneOr>;
}

function DesktopHome() {
  const { user } = useAuth();
  const { t, layout } = useLanguage();
  const isCar = layout === "car";
  // Car companies keep money figures from their staff (enforced server-side too).
  const fin = useCanSeeFinancials();
  // Car companies never show profit, loss or margins (owners included).
  const prof = useShowsProfit();
  // Settings → currency and low stock threshold.
  const { currency, lowStock, loaded: settingsLoaded } = useShopSettings();
  const { loading: shopLoading } = useShop();
  const knownLayout = useKnownLayout(); // the skeleton's shape
  // Product/customer counts arrive in the second loading phase — show "-"
  // until then rather than a misleading 0.
  const [countsReady, setCountsReady] = useState(false);
  const fmtCurrency = (n: number) => fmtMoney(n, currency);
  const lowStockRef = useRef(lowStock);
  lowStockRef.current = lowStock;
  // Car companies restock from Vehicles (stock in) — no Purchases page.
  const restockHref = isCar ? "/items" : "/purchases";

  const SERVICES_ALL = [
    { title: t("dash.items_inventory"), icon: Package,      href: "/items" },
    { title: t("nav.partners"),         icon: Users,        href: "/partners" },
    { title: t("nav.purchases"),        icon: Truck,        href: "/purchases" },
    { title: t("nav.sales"),            icon: ShoppingCart, href: "/sales" },
    { title: t("nav.expenses"),         icon: Wallet,       href: "/expenses" },
    { title: t("nav.reports"),          icon: BarChart3,    href: "/reports" },
    { title: t("nav.proforma"),         icon: FileText,     href: "/sales?tab=proforma" },
    { title: t("nav.payroll"),          icon: HandCoins,       href: "/payroll" },
    { title: t("nav.settings"),         icon: Settings,     href: "/settings" },
  ];
  const SERVICES = SERVICES_ALL
    .filter((x) => !isCar || x.href !== "/purchases")
    .filter((x) => x.href !== "/payroll" || PAYROLL_ROLES.includes(user?.role ?? ""));

  const [stats, setStats]             = useState<Stats>({ products: 0, partners: 0, suppliers: 0, sales: 0, revenue: 0, lowStock: 0, outOfStock: 0 });
  const partnersShown = layout === "car" ? Math.max(0, stats.partners - stats.suppliers) : stats.partners;
  const [stockAlerts, setStockAlerts] = useState<StockAlert[]>([]);
  const [shops, setShops]             = useState<ShopInfo[]>([]);
  const [dailyData, setDailyData]     = useState<DailyRecord[]>([]);
  const [recentSales, setRecentSales] = useState<RecentSale[]>([]);
  const [yesterdayRevenue, setYesterdayRevenue] = useState(0);
  const [expenseToday, setExpenseToday] = useState({ total_expenses: 0, count: 0 });
  // Income outside sales today (Income page, Rentals): lib/income.ts.
  const [incomeToday, setIncomeToday] = useState(0);
  // Rents of rentals starting today (Sales → Rentals): counted with sales.
  const [rentToday, setRentToday] = useState(0);
  const [purchaseCostToday, setPurchaseCostToday] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [dataLoading, setDataLoading] = useState(true);
  const [, setRefreshing]             = useState(false);
  const [productServiceError, setProductServiceError] = useState(false);
  const [, setCountdown]              = useState(REFRESH_INTERVAL);
  const [now, setNow]                 = useState(new Date());

  // One skeleton, once: Home shows itself only when its figures and every
  // widget that loads by itself (stories, "last 3 days", car watch) are in,
  // so nothing pops in afterwards. A part that never answers can't hold the
  // page back for more than HOME_MAX_WAIT.
  const [readyParts, setReadyParts] = useState<ReadonlySet<string>>(new Set());
  const reportReady = useCallback((part: string) => {
    setReadyParts((prev) => (prev.has(part) ? prev : new Set(prev).add(part)));
  }, []);
  const [waitedEnough, setWaitedEnough] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setWaitedEnough(true), HOME_MAX_WAIT);
    return () => clearTimeout(id);
  }, []);

  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const refreshRef   = useRef<ReturnType<typeof setInterval> | null>(null);
  const clockRef     = useRef<ReturnType<typeof setInterval> | null>(null);

  function applyCache(c: DashCache) {
    setStats(c.stats); setCountsReady(true);
    setStockAlerts(c.stockAlerts);
    setDailyData(c.dailyData);
    setRecentSales(c.recentSales);
    setYesterdayRevenue(c.yesterdayRevenue);
    setExpenseToday(c.expenseToday);
    setPurchaseCostToday(c.purchaseCostToday);
    setShops(c.shops);
  }

  const loadAll = async (soft = false) => {
    if (soft) setRefreshing(true);
    const today = toDateStr(new Date());
    // Figures cover the last 7 days (today included), like the lists' "7 days" preset.
    const weekFrom = (() => { const d = new Date(); d.setDate(d.getDate() - 6); return toDateStr(d); })();

    // ── Phase 1: critical KPIs — unblocks UI fast ──────────────────────────
    try {
      const [salesRes, stockRes, recentRes] = await Promise.allSettled([
        saleRequest(`/sales/summary?from_date=${weekFrom}&to_date=${today}`),
        itemRequest(`/products/stock-alerts?threshold=${lowStockRef.current}`),
        saleRequest("/sales?page=1&limit=8"),
      ]);

      const saleCount = salesRes.status === "fulfilled" ? (salesRes.value?.data?.sales_count ?? 0) : 0;
      const revenue   = salesRes.status === "fulfilled" ? (salesRes.value?.data?.revenue ?? 0) : 0;
      const alertItems: StockAlert[] = stockRes.status === "fulfilled" ? (stockRes.value?.data ?? []) : [];
      const recent: RecentSale[]    = recentRes.status === "fulfilled" ? (recentRes.value?.data?.items ?? []) : [];

      setStats((prev) => ({
        ...prev, sales: saleCount, revenue,
        lowStock:   alertItems.filter((a) => a.quantity > 0).length,
        outOfStock: alertItems.filter((a) => a.quantity === 0).length,
      }));
      // Emptiest first, so the circles show what needs restocking most; the rest show as +N.
      setStockAlerts([...alertItems].sort((x, y) => x.quantity - y.quantity).slice(0, 8));
      setRecentSales(recent);
      setProductServiceError(stockRes.status === "rejected");
    } catch { /* non-fatal */ }

    setDataLoading(false); // unblock render after phase 1

    // ── Phase 2: secondary data — loads in background ──────────────────────
    try {
      incomeTotals(today, today, isCar).then((x) => { setIncomeToday(x.total); setRentToday(x.rentals); })
        .catch(() => { setIncomeToday(0); setRentToday(0); });
      const [productsRes, partnersRes, shopsRes, dailyRes, expenseRes, purchaseRes] = await Promise.allSettled([
        itemRequest("/products?page=1&limit=1"),
        partnerRequest("/suppliers?limit=50"),
        listShops({ limit: 20 }),
        reportRequest("/reports/daily?days=14"),
        expenseRequest(`/expenses/summary?from_date=${weekFrom}&to_date=${today}`),
        purchaseRequest(`/purchases/summary?from_date=${weekFrom}&to_date=${today}`),
      ]);

      const productCount = productsRes.status === "fulfilled" ? (productsRes.value?.data?.total ?? 0) : 0;
      const partnerCount = partnersRes.status === "fulfilled"
        ? (Array.isArray(partnersRes.value?.data) ? partnersRes.value.data.length
            : (partnersRes.value?.data?.total ?? 0)) : 0;
      // Suppliers are partners with a TIN; car companies don't count them.
      const partnerRows: { address?: string | null }[] = partnersRes.status === "fulfilled"
        ? (Array.isArray(partnersRes.value?.data) ? partnersRes.value.data : (partnersRes.value?.data?.items ?? [])) : [];
      const supplierCount = partnerRows.filter((p) => p.address?.startsWith("TIN:")).length;
      const newShops: ShopInfo[] = shopsRes.status === "fulfilled" ? (shopsRes.value?.items ?? []) : [];
      const daily: DailyRecord[] = dailyRes.status === "fulfilled" ? (dailyRes.value?.data ?? []) : [];
      // Figures as numbers whatever the server sent (a decimal string, null,
      // nothing at all): a missing one counts as 0, never as "NaN" on screen.
      const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
      const expRaw = expenseRes.status === "fulfilled" ? expenseRes.value?.data : null;
      const expData = { total_expenses: num(expRaw?.total_expenses), count: num(expRaw?.count) };
      const purchData = purchaseRes.status === "fulfilled" ? purchaseRes.value?.data : null;
      const purchCost = purchData?.total_cost != null
        ? num(purchData.total_cost)
        : (Array.isArray(purchData?.items)
            ? purchData.items.reduce((s: number, p: { total_cost?: unknown }) => s + num(p.total_cost), 0)
            : 0);
      // The 7 days before this week, for the revenue comparison.
      const prevWeek = new Set(Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - 7 - i); return toDateStr(d); }));
      const yRev = daily.reduce((sum, d) => sum + (d.day && prevWeek.has(d.day) ? (d.revenue ?? 0) : 0), 0);

      setStats((prev) => {
        const next = { ...prev, products: productCount, partners: partnerCount, suppliers: supplierCount };
        // Persist full snapshot for instant next-visit render
        writeDashCache({
          stats: next, stockAlerts: [], dailyData: daily, recentSales: [],
          yesterdayRevenue: yRev, expenseToday: expData,
          purchaseCostToday: purchCost, shops: newShops,
        });
        return next;
      });
      setShops(newShops);
      setDailyData(daily);
      setYesterdayRevenue(yRev);
      setExpenseToday(expData);
      setPurchaseCostToday(purchCost);
      setLastUpdated(new Date());
      setProductServiceError((prev) => prev || productsRes.status === "rejected");
      setCountsReady(true);
    } catch { /* non-fatal */ } finally {
      setRefreshing(false);
    }
  };

  // A sale recorded in the panel shows in the figures at once.
  useEffect(() => {
    const onSold = () => { void loadAll(true); };
    window.addEventListener(POS_SOLD_EVENT, onSold);
    return () => window.removeEventListener(POS_SOLD_EVENT, onSold);
  });

  const manualRefresh = () => {
    loadAll(true);
    setCountdown(REFRESH_INTERVAL);
    if (countdownRef.current) clearInterval(countdownRef.current);
    if (refreshRef.current)   clearInterval(refreshRef.current);
    countdownRef.current = setInterval(() => setCountdown((c) => (c <= 1 ? REFRESH_INTERVAL : c - 1)), 1000);
    refreshRef.current   = setInterval(() => { loadAll(true); setCountdown(REFRESH_INTERVAL); }, REFRESH_INTERVAL * 1000);
  };

  useEffect(() => {
    if (!user) return;

    // Hydrate from cache immediately — zero-wait first paint
    const cached = readDashCache();
    if (cached) {
      applyCache(cached);
      setDataLoading(false);   // skip skeleton entirely on cache hit
    }

    loadAll();
    clockRef.current     = setInterval(() => setNow(new Date()), 1000);
    countdownRef.current = setInterval(() => setCountdown((c) => (c <= 1 ? REFRESH_INTERVAL : c - 1)), 1000);
    refreshRef.current   = setInterval(() => { loadAll(true); setCountdown(REFRESH_INTERVAL); }, REFRESH_INTERVAL * 1000);
    return () => {
      [clockRef, countdownRef, refreshRef].forEach((r) => { if (r.current) clearInterval(r.current); });
    };
  }, [user?.shop_id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-fetch stock alerts once the shop's own low-stock threshold is known/changed.
  useEffect(() => {
    if (user && settingsLoaded) loadAll(true);
  }, [lowStock, settingsLoaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const chartData = useMemo(() => {
    const byDay: Record<string, DailyRecord> = {};
    dailyData.forEach((d) => { if (d.day) byDay[d.day] = d; });
    const result = [];
    for (let i = 7; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const key = toDateStr(d);
      const row = byDay[key] ?? { day: key, revenue: 0, profit: 0, sales_count: 0 };
      result.push({ day: shortDay(key), revenue: row.revenue, profit: row.profit });
    }
    return result;
  }, [dailyData]);

  const widgetsReady = waitedEnough || (isCar ? ["stories", "today", "watch"] : ["stories"]).every((p) => readyParts.has(p));
  const ready = !dataLoading && widgetsReady;
  usePageLoading(!user || shopLoading || !ready);
  // Wait for the business too: what the home shows depends on its type.
  if (!user || shopLoading) return <HomeSkeleton isCar={knownLayout === "car"} fin={fin || (knownLayout !== null && knownLayout !== "car")} prof={knownLayout !== "car"} />;

  const onlineCount = shops.filter((s) => shopPresence(s.last_seen_at, now).online).length;
  const revDeltaPct = yesterdayRevenue > 0
    ? Math.round(((stats.revenue - yesterdayRevenue) / yesterdayRevenue) * 100)
    : null;
  const netProfit = stats.revenue + rentToday + incomeToday - purchaseCostToday - expenseToday.total_expenses;
  const totalCosts = purchaseCostToday + expenseToday.total_expenses;
  const purchasePct = stats.revenue > 0 ? Math.min(100, Math.round((purchaseCostToday / stats.revenue) * 100)) : 0;
  const expensePct  = stats.revenue > 0 ? Math.min(100 - purchasePct, Math.round((expenseToday.total_expenses / stats.revenue) * 100)) : 0;
  const netPct      = Math.max(0, 100 - purchasePct - expensePct);

  return (
    <HomeReadyProvider value={reportReady}>
    {!ready && <HomeSkeleton isCar={isCar} fin={fin} prof={prof} />}
    {/* Built (and its widgets loading) behind the skeleton, out of sight and
        out of reach, then shown all at once. */}
    <div className={ready ? "min-h-screen hgv-fade-in" : "pointer-events-none invisible fixed inset-x-0 top-0 -z-10"}
      aria-hidden={!ready} inert={!ready}>
      <main className="max-w-7xl mx-auto px-3 sm:px-5 py-2 sm:py-2.5 compact:max-w-[1480px] space-y-2">

        {/* ── PRODUCT SERVICE ERROR BANNER ───────────────────────────────────── */}
        {productServiceError && (
          <div className="flex items-center gap-2 bg-accent-soft border border-accent/30 rounded-press px-3 py-1.5">
            <AlertTriangle size={11} className="text-accent-dark shrink-0" />
            <p className="text-[11px] text-accent-dark flex-1 min-w-0">
              {t("dash.service_error")}
            </p>
            <button
              onClick={manualRefresh}
              className="text-[11px] font-bold text-accent-dark bg-white hover:bg-accent-soft px-2 py-0.5 rounded-press shrink-0 transition-colors duration-200"
            >
              {t("common.retry")}
            </button>
          </div>
        )}

        {/* ── STORIES first, as on Facebook: what needs a look, and what was added.
             Car companies: the stories share one band with the "last 3 days"
             counters, which fill the room the stories don't need. ── */}
        {isCar && <TodayStatus leading={<Stories />} />}

        {/* Shops have no stories: the key figures have the band to themselves. */}
        <div className={isCar ? "" : "flex flex-col gap-2 lg:flex-row lg:items-stretch"}>

        {/* ── KEY FIGURES — one compact row ─────────────────────────────────── */}
        <section className={`hgv-stat-row grid grid-cols-2 gap-2 sm:grid-cols-3 ${isCar ? (fin ? "lg:grid-cols-6" : "lg:grid-cols-5") : "min-w-0 flex-1 content-center lg:grid-cols-3"}`}>
          {fin && <StatCard size="sm"
            label={t("dash.revenue_week")}
            value={fmtCurrency(stats.revenue)}
            icon={<TrendingUp size={15} strokeWidth={2} />}
            tone="green"
            href="/reports"
            delta={revDeltaPct !== null ? { value: `${Math.abs(revDeltaPct)}%`, direction: revDeltaPct >= 0 ? "up" : "down" } : undefined}
            subtitle={yesterdayRevenue > 0 ? `${t("dash.prev_week")}: ${fmtCurrency(yesterdayRevenue)}` : undefined}
          />}
          <StatCard size="sm" label={t("dash.products")} value={countsReady ? stats.products.toLocaleString() : "-"}
            icon={<Package size={15} strokeWidth={2} />} tone="blue" href="/items" />
          <StatCard size="sm" label={t("dash.partners")} value={countsReady ? partnersShown.toLocaleString() : "-"}
            icon={<Users size={15} strokeWidth={2} />} tone="blue" href="/partners" />
          <StatCard size="sm" label={t("dash.sales_week")} value={stats.sales.toLocaleString()}
            icon={<ShoppingCart size={15} strokeWidth={2} />} tone="blue" href="/sales" />
          <StatCard size="sm" label={t("items.low_stock")} value={stats.lowStock.toLocaleString()}
            icon={<AlertTriangle size={15} strokeWidth={2} />}
            tone={stats.lowStock > 0 ? "amber" : "slate"} href="/items" />
          <StatCard size="sm" label={t("items.out_stock")} value={stats.outOfStock.toLocaleString()}
            icon={<Package size={15} strokeWidth={2} />}
            tone={stats.outOfStock > 0 ? "red" : "slate"} href="/items" />
        </section>
        </div>

        {/* ── CAR WATCH — pending transfers, fines, missing details ─────────── */}
        {isCar && <VehicleWatch />}

        <div className="hgv-notch-divider" aria-hidden="true" />

        {/* ── TODAY'S SHOP STATUS — one ruled panel, not four colored tiles ──── */}
        {fin && (<>
        <section className="bg-white border border-border rounded-data px-3 py-2.5">
          <div className="flex items-center justify-between mb-2">
            <h2 className="font-display font-semibold text-text text-sm flex items-center gap-2">
              <DollarSign size={14} className="text-ink" />
              {t("dash.shop_status_week")}
            </h2>
            <Link href="/reports" className="text-[11px] font-semibold text-ink hover:text-ink-dark flex items-center gap-0.5 transition-colors duration-200">
              {t("dash.full_report")} <ChevronRight size={12} />
            </Link>
          </div>

          <div className={`grid grid-cols-2 ${isCar ? "sm:grid-cols-2" : "sm:grid-cols-4"} divide-y sm:divide-y-0 sm:divide-x divide-border border border-border rounded-data overflow-hidden`}>
            <div className="px-2.5 py-2">
              <p className="text-[11px] text-text-faint uppercase tracking-wide font-medium">{t("dash.revenue_week")}</p>
              <p className="hgv-figure text-sm font-semibold text-success mt-0.5">{stats.revenue > 0 ? fmtCurrency(stats.revenue) : "-"}</p>
              <p className="text-[11px] text-text-faint mt-0.5">{stats.sales} {t("dash.sales_week")}</p>
            </div>
            {!isCar && <div className="px-2.5 py-2">
              <p className="text-[11px] text-text-faint uppercase tracking-wide font-medium">{t("nav.purchases")}</p>
              <p className="hgv-figure text-sm font-semibold text-text mt-0.5">{purchaseCostToday > 0 ? fmtCurrency(purchaseCostToday) : "-"}</p>
              <p className="text-[11px] text-text-faint mt-0.5">{t("dash.stock_cost")}</p>
            </div>}
            {rentToday > 0 && <div className="px-2.5 py-2">
              <p className="text-[11px] text-text-faint uppercase tracking-wide font-medium">{t("rental.title")}</p>
              <p className="hgv-figure text-sm font-semibold text-success mt-0.5">{fmtCurrency(rentToday)}</p>
              <p className="text-[11px] text-text-faint mt-0.5">{t("rental.rent")}</p>
            </div>}
            {incomeToday > 0 && <div className="px-2.5 py-2">
              <p className="text-[11px] text-text-faint uppercase tracking-wide font-medium">{t("income.title")}</p>
              <p className="hgv-figure text-sm font-semibold text-success mt-0.5">{fmtCurrency(incomeToday)}</p>
              <p className="text-[11px] text-text-faint mt-0.5">{t("income.other_income")}</p>
            </div>}
            <div className="px-2.5 py-2">
              <p className="text-[11px] text-text-faint uppercase tracking-wide font-medium">{t("nav.expenses")}</p>
              <p className="hgv-figure text-sm font-semibold text-warning mt-0.5">{expenseToday.total_expenses > 0 ? fmtCurrency(expenseToday.total_expenses) : "-"}</p>
              <p className="text-[11px] text-text-faint mt-0.5">{expenseToday.count} {t("expenses.records")}</p>
            </div>
            {prof && <div className="px-2.5 py-2">
              <p className="text-[11px] text-text-faint uppercase tracking-wide font-medium">{t("dash.net_profit")}</p>
              <p className={`hgv-figure text-sm font-semibold mt-0.5 ${netProfit >= 0 ? "text-ink" : "text-accent-dark"}`}>
                {totalCosts > 0 || stats.revenue > 0 ? fmtCurrency(netProfit) : "-"}
              </p>
              <p className="text-[11px] text-text-faint mt-0.5">
                {netProfit >= 0 ? t("dash.profitable") : t("dash.at_loss")}
              </p>
            </div>}
          </div>

          {stats.revenue > 0 && (
            <div className="mt-3">
              <div className="flex h-1.5 overflow-hidden gap-px rounded-full">
                {purchasePct > 0 && <div className="bg-border-strong" style={{ width: `${purchasePct}%` }} />}
                {expensePct  > 0 && <div className="bg-warning"       style={{ width: `${expensePct}%` }} />}
                {prof && netPct > 0 && <div className="bg-success flex-1" />}
              </div>
              <div className="flex flex-wrap items-center gap-3 mt-2">
                {!isCar && <span className="flex items-center gap-1 text-[11px] text-text-muted">
                  <span className="w-2 h-1.5 rounded-sm bg-border-strong inline-block" /> {t("nav.purchases")} {purchasePct}%
                </span>}
                <span className="flex items-center gap-1 text-[11px] text-text-muted">
                  <span className="w-2 h-1.5 rounded-sm bg-warning inline-block" /> {t("nav.expenses")} {expensePct}%
                </span>
                {prof && <span className="flex items-center gap-1 text-[11px] text-text-muted">
                  <span className="w-2 h-1.5 rounded-sm bg-success inline-block" /> {t("dash.profit_label")} {netPct}%
                </span>}
                <Link href="/expenses" className="ml-auto text-[11px] font-semibold text-paper bg-ink hover:bg-ink-dark px-2.5 py-1 rounded-press flex items-center gap-1 transition-colors duration-200">
                  <Receipt size={10} /> {t("expenses.add")}
                </Link>
              </div>
            </div>
          )}
        </section>
        </>)}

        {/* ── BUSINESS PROGRESS ───────────────────────────────────────────────── */}
        <section className={`grid grid-cols-1 gap-2 ${prof ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
          {/* Stock health */}
          {(() => {
            const total = stats.products;
            const healthy = total - stats.lowStock - stats.outOfStock;
            const healthPct = total > 0 ? Math.round((healthy / total) * 100) : 100;
            const lowPct    = total > 0 ? Math.round((stats.lowStock   / total) * 100) : 0;
            const outPct    = total > 0 ? Math.round((stats.outOfStock / total) * 100) : 0;
            return (
              <div className="bg-white border border-border rounded-data p-2.5">
                <div className="flex items-center justify-between mb-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted flex items-center gap-1.5">
                    <Package size={11} className="text-ink" /> {t("dash.stock_health")}
                  </p>
                  <span className={`hgv-figure text-[11px] font-bold ${
                    healthPct >= 80 ? "text-success" : healthPct >= 50 ? "text-warning" : "text-accent-dark"
                  }`}>{healthPct}%</span>
                </div>
                <div className="flex h-1.5 rounded-full overflow-hidden gap-px mb-1.5">
                  {healthy    > 0 && <div className="bg-success" style={{ width: `${healthPct}%` }} />}
                  {stats.lowStock > 0 && <div className="bg-warning" style={{ width: `${lowPct}%` }} />}
                  {stats.outOfStock > 0 && <div className="bg-accent" style={{ width: `${outPct}%` }} />}
                </div>
                <div className="flex flex-wrap gap-2.5">
                  <span className="flex items-center gap-1 text-[11px] text-text-muted"><span className="w-2 h-1.5 rounded-sm bg-success inline-block" /> {healthy} {t("dash.healthy")}</span>
                  {stats.lowStock   > 0 && <span className="flex items-center gap-1 text-[11px] text-text-muted"><span className="w-2 h-1.5 rounded-sm bg-warning inline-block" /> {stats.lowStock} {t("items.low_stock")}</span>}
                  {stats.outOfStock > 0 && <span className="flex items-center gap-1 text-[11px] text-text-muted"><span className="w-2 h-1.5 rounded-sm bg-accent inline-block" /> {stats.outOfStock} {t("items.out_stock")}</span>}
                </div>
              </div>
            );
          })()}

          {/* Net margin */}
          {prof && (() => {
            const margin = stats.revenue > 0 ? Math.round((netProfit / stats.revenue) * 100) : 0;
            const capped  = Math.min(100, Math.max(0, margin));
            const isGood  = margin >= 20;
            const barColor = margin < 0 ? "var(--color-accent)" : margin < 15 ? "var(--color-warning)" : "var(--color-success)";
            const textColor = margin < 0 ? "text-accent-dark" : margin < 15 ? "text-warning" : "text-success";
            return (
              <div className="bg-white border border-border rounded-data p-2.5">
                <div className="flex items-center justify-between mb-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted flex items-center gap-1.5">
                    <TrendingUp size={11} className="text-ink" /> {t("dash.profit_margin")}
                  </p>
                  <span className={`hgv-figure text-[11px] font-bold ${textColor}`}>{margin}%</span>
                </div>
                <div className="relative h-1.5 bg-paper-dim rounded-full overflow-hidden mb-1.5">
                  <div className="absolute inset-y-0 left-0 rounded-full transition-all duration-700" style={{ width: `${capped}%`, backgroundColor: barColor }} />
                </div>
                <div className="flex items-center justify-between text-[11px] text-text-faint">
                  <span>{t("dash.revenue_week")}: {fmtCurrency(stats.revenue)}</span>
                  <span className={isGood ? "text-success font-semibold" : ""}>{isGood ? t("dash.margin_healthy") : margin < 0 ? t("dash.margin_loss") : t("dash.margin_fair")}</span>
                </div>
              </div>
            );
          })()}

          {/* Shops online */}
          {(() => {
            const pct = shops.length > 0 ? Math.round((onlineCount / shops.length) * 100) : 0;
            return (
              <div className="bg-white border border-border rounded-data p-2.5">
                <div className="flex items-center justify-between mb-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted flex items-center gap-1.5">
                    <Globe size={11} className="text-ink" /> {t("dash.shops_live")}
                  </p>
                  <span className="hgv-figure flex items-center gap-1 text-[11px] font-bold text-success">
                    <span className="w-1.5 h-1.5 rounded-full bg-success" />{onlineCount}/{shops.length}
                  </span>
                </div>
                <div className="relative h-1.5 bg-paper-dim rounded-full overflow-hidden mb-1.5">
                  <div className="absolute inset-y-0 left-0 rounded-full bg-success transition-all duration-700" style={{ width: `${pct}%` }} />
                </div>
                <div className="flex items-center justify-between text-[11px] text-text-faint">
                  <span>{onlineCount} {t("dash.online_now")}</span>
                  <span>{pct}% {t("common.active")}</span>
                </div>
              </div>
            );
          })()}
        </section>

        {/* ── 7-DAY CHART + RECENT SALES — asymmetric 3/2 split on desktop ──── */}
        <div className="grid md:grid-cols-5 gap-2">
          {fin && (
          <section className="md:col-span-3 bg-white border border-border rounded-data p-2.5">
            {/* Car companies: sales, expenses, fines and pending — no profit line. */}
            {isCar ? <CarPerformanceChart daily={dailyData} fmtCurrency={fmtCurrency} /> : (<>
            <div className="flex items-center justify-between mb-1">
              <div>
                <h2 className="font-display font-semibold text-text text-sm flex items-center gap-2">
                  <Activity size={13} className="text-ink" />
                  {t("dash.revenue_7d")}
                </h2>
                <p className="text-[11px] text-text-faint mt-0.5">
                  {t("common.total")}: <span className="hgv-figure">{fmtCurrency(chartData.reduce((s, d) => s + d.revenue, 0))}</span>
                </p>
              </div>
              <Link href="/reports" className="text-[11px] font-semibold text-ink hover:text-ink-dark flex items-center gap-0.5 transition-colors duration-200">
                {t("dash.full_report")} <ChevronRight size={12} />
              </Link>
            </div>

            <ResponsiveContainer width="100%" height={180}>
              <AreaChart data={chartData} margin={{ top: 6, right: 4, bottom: 0, left: -20 }}>
                <defs>
                  <linearGradient id="revFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%"  stopColor="#0a66c2" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="#0a66c2" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="profFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%"  stopColor="#057642" stopOpacity={0.18} />
                    <stop offset="95%" stopColor="#057642" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: "#767676" }} tickLine={false} axisLine={false} />
                <YAxis hide />
                <Tooltip
                  contentStyle={{ fontSize: 10, borderRadius: 2, border: "1px solid #e0dfdc", boxShadow: "0 2px 8px rgba(0,0,0,.1)" }}
                  formatter={(v: unknown, name: unknown) => [
                    fmtCurrency(typeof v === "number" ? v : 0),
                    name === "revenue" ? t("dash.revenue_label") : t("dash.profit_label"),
                  ]}
                />
                <Area type="monotone" dataKey="revenue" stroke="#0a66c2" fill="url(#revFill)" strokeWidth={2} dot={false} />
                <Area type="monotone" dataKey="profit"  stroke="#057642" fill="url(#profFill)" strokeWidth={1.5} dot={false} strokeDasharray="4 2" />
              </AreaChart>
            </ResponsiveContainer>
            <div className="flex items-center gap-3 mt-1.5">
              <span className="flex items-center gap-1 text-[11px] text-text-muted">
                <span className="w-2.5 h-0.5 rounded bg-ink inline-block" /> {t("dash.revenue_label")}
              </span>
              <span className="flex items-center gap-1 text-[11px] text-text-muted">
                <span className="w-2.5 h-0.5 rounded bg-success inline-block" /> {t("dash.profit_label")}
              </span>
            </div>
            </>)}
          </section>
          )}

          <section className={`${fin ? "md:col-span-2" : "md:col-span-5"} bg-white border border-border rounded-data overflow-hidden`}>
            <div className="flex items-center justify-between px-3 pt-2.5 pb-1.5">
              <h2 className="font-display font-semibold text-text text-sm flex items-center gap-2">
                <Receipt size={13} className="text-ink" />
                {t("dash.recent_sales")}
              </h2>
              <Link href="/sales" className="text-[11px] font-semibold text-ink hover:text-ink-dark flex items-center gap-0.5 transition-colors duration-200">
                {t("dash.all_sales")} <ChevronRight size={12} />
              </Link>
            </div>

            {recentSales.length === 0 ? (
              <div className="px-3 pb-2.5 text-text-faint text-xs flex items-center gap-2 py-4">
                <ShoppingCart size={13} /> {t("dash.no_sales_today")}
              </div>
            ) : (
              <div>
                {recentSales.map((sale) => (
                  <div key={sale.id} className="hgv-ledger-row flex items-center gap-2 px-3 py-1.5">
                    <ShoppingCart size={13} className="text-text-faint shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold text-text truncate">{sale.product_name || t("nav.sales")}{refundBadge(sale, t) && <span className="text-accent"> · {refundBadge(sale, t)}</span>}</p>
                      <p className="text-[11px] text-text-faint">
                        {sale.quantity} {sale.quantity !== 1 ? t("dash.unit_plural") : t("dash.unit_singular")}
                        {sale.created_at ? ` · ${timeAgo(parseUTC(sale.created_at), t)}` : ""}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="hgv-figure text-xs font-semibold text-text">{fmtCurrency(sale.total_amount)}</p>
                      {prof && sale.profit != null && sale.profit > 0 && (
                        <p className="hgv-figure text-[11px] text-success">+{fmtCurrency(sale.profit)}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="px-3 py-2 border-t border-border">
              <Link href="/sales"
                className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-paper bg-ink hover:bg-ink-dark py-1.5 rounded-press transition-colors duration-200">
                <Plus size={11} /> {t("dash.record_new_sale")}
              </Link>
            </div>
          </section>
        </div>

        {/* ── STOCK ALERTS + QUICK ACTIONS ────────────────────────────────────── */}
        <div className="grid md:grid-cols-2 gap-2">

          <section className="bg-white border border-border rounded-data overflow-hidden">
            <div className="flex items-center justify-between px-3 pt-2.5 pb-1.5">
              <h2 className="font-display font-semibold text-text text-sm flex items-center gap-2">
                <AlertTriangle size={13} className="text-accent" />
                {t("reports.stock_alerts")}
                {stats.lowStock + stats.outOfStock > 0 && (
                  <span className="hgv-stamp text-[11px] text-accent-dark border-accent/50">
                    {stats.lowStock + stats.outOfStock}
                  </span>
                )}
              </h2>
              <Link href="/items" className="text-[11px] font-semibold text-ink hover:text-ink-dark flex items-center gap-0.5 transition-colors duration-200">
                {t("dash.view_all")} <ChevronRight size={12} />
              </Link>
            </div>

            {stockAlerts.length === 0 ? (
              <div className="px-3 pb-2.5 flex items-center gap-2.5 py-4">
                <CheckCircle size={16} className="text-success" />
                <div>
                  <p className="font-semibold text-text text-xs">{t("dash.all_stock_healthy")}</p>
                  <p className="text-text-faint text-[11px]">{t("dash.no_restock_needed")}</p>
                </div>
              </div>
            ) : (
              <StockAlertCircles items={stockAlerts} total={Math.max(stockAlerts.length, stats.lowStock + stats.outOfStock)}
                threshold={lowStock} isCar={isCar} allHref={isCar ? "/items" : "/items?stock=low"} fmtMoney={fmtCurrency} />
            )}

            {stockAlerts.length > 0 && (
              <div className="px-3 py-2 border-t border-border">
                <Link href={restockHref}
                  className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-ink bg-ink-soft hover:bg-[#d0e8ff] py-1.5 rounded-press transition-colors duration-200">
                  <Truck size={11} /> {t("items.go_purchases")}
                </Link>
              </div>
            )}
          </section>

          {/* Quick actions — one primary CTA + a plain list, not four identical tiles */}
          <section className="bg-white border border-border rounded-data p-2.5">
            <h2 className="font-display font-semibold text-text text-sm mb-1.5">{t("dash.quick_actions")}</h2>

            <Link href="/sales"
              className="flex items-center gap-2.5 px-2.5 py-2 rounded-press bg-accent text-paper mb-1.5 transition-colors duration-200 hover:bg-accent-dark">
              <Plus size={15} strokeWidth={2.25} className="shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold leading-tight">{t("dash.new_sale")}</p>
                <p className="text-[11px] text-paper/75 mt-0.5 truncate">{t("dash.new_sale_desc")}</p>
              </div>
            </Link>

            <div className="border border-border rounded-data overflow-hidden">
              {[
                ...(isCar ? [] : [{ href: "/purchases", icon: Truck, label: t("dash.new_purchase"), desc: t("dash.new_purchase_desc") }]),
                { href: "/expenses",  icon: Wallet,    label: t("nav.expenses"),       desc: t("dash.expenses_desc") },
                { href: "/reports",            icon: BarChart3, label: t("dash.view_reports"),  desc: t("dash.charts_analytics") },
              ].map((a) => (
                <Link key={a.href} href={a.href}
                  className="hgv-ledger-row flex items-center gap-2.5 px-2.5 py-1.5 last:border-b-0">
                  <a.icon size={15} className="text-text-muted shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-text leading-tight">{a.label}</p>
                    <p className="text-[11px] text-text-faint mt-0.5 truncate">{a.desc}</p>
                  </div>
                  <ChevronRight size={13} className="text-text-faint shrink-0" />
                </Link>
              ))}
            </div>

            {stats.sales > 0 && (
              <div className="mt-1.5 px-2.5 py-1.5 bg-paper-dim rounded-data flex items-center gap-2.5">
                <TrendingUp size={14} className="text-success shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-text">
                    <span className="hgv-figure">{stats.sales}</span> {stats.sales !== 1 ? t("dash.sale_plural") : t("dash.sale_singular")} · <span className="hgv-figure">{fmtCurrency(stats.revenue)}</span>
                  </p>
                  {revDeltaPct !== null && (
                    <p className={`text-[11px] font-medium mt-0.5 flex items-center gap-1 ${revDeltaPct >= 0 ? "text-success" : "text-accent-dark"}`}>
                      {revDeltaPct >= 0 ? <TrendingUp size={9} /> : <TrendingDown size={9} />}
                      <span className="hgv-figure">{Math.abs(revDeltaPct)}%</span> {t("dash.vs_yesterday")}
                    </p>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* ── BUSINESS SERVICES — a plain index list, not eight identical tiles ── */}
        <section className="bg-white border border-border rounded-data overflow-hidden">
          <h2 className="font-display font-semibold text-text text-sm px-3 pt-2.5 pb-1.5">{t("dash.services")}</h2>
          <div className="grid sm:grid-cols-2">
            {SERVICES.map((svc) => {
              const Icon = svc.icon;
              return (
                <Link key={svc.href} href={svc.href}
                  className="hgv-ledger-row flex items-center gap-2.5 px-3 py-1.5 group"
                >
                  <Icon size={14} className="text-text-muted shrink-0" />
                  <p className="text-xs font-medium text-text flex-1">{svc.title}</p>
                  <ChevronRight size={13} className="text-text-faint shrink-0 transition-transform duration-200 group-hover:translate-x-0.5" />
                </Link>
              );
            })}
          </div>
        </section>

        <div className="hgv-notch-divider" aria-hidden="true" />

        {/* ── FOOTER ──────────────────────────────────────────────────────────── */}
        <footer className="pb-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">

            {/* Brand — back to the top of Home */}
            <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} aria-label={t("nav.home")}
              className="flex items-center gap-2 rounded-press text-left transition-opacity hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink">
              <img src="/higoverse-logo.png" alt="Higoverse" className="w-7 h-7 rounded-press object-cover" />
              <div>
                <p className="font-display text-xs font-semibold text-text">Higoverse</p>
                <p className="text-[11px] text-text-faint">{t("dash.footer_tagline")}</p>
              </div>
            </button>

            {/* Live business snapshot — plain text, separated by middots */}
            <div className="flex items-center gap-2.5 flex-wrap justify-center text-[11px] text-text-muted">
              <span className="flex items-center gap-1 font-medium">
                <Package size={11} className="text-text-faint" /> {stats.products} {t("dash.products")}
              </span>
              <span className="text-border-strong">·</span>
              <span className="flex items-center gap-1 font-medium">
                <Users size={11} className="text-text-faint" /> {partnersShown} {t("dash.partners")}
              </span>
              <span className="text-border-strong">·</span>
              <span className="flex items-center gap-1 font-medium">
                <ShoppingCart size={11} className="text-text-faint" /> {stats.sales} {t("dash.sales_week")}
              </span>
              {fin && stats.revenue > 0 && (
                <>
                  <span className="text-border-strong">·</span>
                  <span className="hgv-figure flex items-center gap-1 font-medium text-success">
                    <TrendingUp size={11} /> {fmtCurrency(stats.revenue)}
                  </span>
                </>
              )}
              {onlineCount > 0 && (
                <>
                  <span className="text-border-strong">·</span>
                  <span className="flex items-center gap-1 font-medium text-success">
                    <span className="w-1 h-1 rounded-full bg-success" />
                    {onlineCount} {t("dash.shops_live")}
                  </span>
                </>
              )}
              {stats.lowStock > 0 && (
                <>
                  <span className="text-border-strong">·</span>
                  <span className="flex items-center gap-1 font-medium text-warning">
                    <AlertTriangle size={11} /> {stats.lowStock} {t("dash.low_stock_label")}
                  </span>
                </>
              )}
            </div>

            {/* Copyright + sync */}
            <div className="text-center sm:text-right">
              <p className="text-[11px] text-text-faint font-medium">© {new Date().getFullYear()} Higoverse</p>
              {lastUpdated && (
                <p className="text-[11px] text-text-faint/70 mt-0.5">{t("dash.synced")} {fmtTime(lastUpdated)}</p>
              )}
            </div>

          </div>
        </footer>

      </main>
    </div>
    </HomeReadyProvider>
  );
}
