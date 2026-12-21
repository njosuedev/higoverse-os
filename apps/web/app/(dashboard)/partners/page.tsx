"use client";

import { stampPdf } from "@/lib/printed-doc";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { isZero } from "@/lib/format";
import Link from "next/link";
import { partnerRequest } from "@/lib/supplier-api";
import { itemRequest } from "@/lib/product-api";
import { useAutoRefresh, useDebounce } from "@/lib/hooks";
import { useLanguage } from "@/lib/language-context";
import { pdfInLanguage, pt } from "@/lib/pdf-i18n";
import LiveDot from "@/app/components/ui/LiveDot";
import DeepLink from "@/app/components/DeepLink";
import { saleRequest } from "@/lib/sale-api";
import { depositSummary, parseAttributes } from "@/lib/business-layout";
import Pagination from "@/app/components/ui/Pagination";
import CountryPicker from "@/app/components/ui/CountryPicker";
import { matchCountry } from "@/lib/countries";
import {
  Plus, Trash2, Pencil, X, UserCheck, Activity, Package, ShoppingCart, Building2, Phone, Mail, MapPin, Download, Upload, FileSpreadsheet, FileText, Users, RefreshCw, Search, Filter, ChevronDown,
} from "lucide-react";
import { PartnersSkeleton } from "@/app/components/dashboard/PageSkeletons";
import { useKnownLayout } from "@/lib/layout-hint";
import { askConfirm, notify } from "@/lib/dialogs";
import { usePageLoading } from "@/lib/page-load";

interface RawPartner {
  id: string; name: string; phone?: string; email?: string; address?: string; id_number?: string | null;
  // A customer's own TIN, company and country (printed on proformas).
  tin?: string | null; company?: string | null; country?: string | null;
}
interface Partner extends RawPartner { tin: string; customer_tin: string; realAddress: string; partnerType: "supplier" | "customer"; }
interface Product { id: string; supplier_id?: string | null; selling_price?: number; attributes?: string | null; }
interface FormErrors {
  name?: string; contact?: string; phone?: string; tin?: string; email?: string; customer_tin?: string;
  address?: string; id_number?: string; country?: string;
}
type ModalMode = "create" | "edit";

function encodeAddress(tin: string, address: string): string {
  const t = tin.trim(), a = address.trim();
  if (t && a) return `TIN:${t}|${a}`;
  if (t) return `TIN:${t}`;
  return a;
}

function decodePartner(raw: RawPartner): Partner {
  const addr = raw.address ?? "";
  let tin = "", realAddress = "";
  if (addr.startsWith("TIN:")) {
    const pipe = addr.indexOf("|");
    if (pipe !== -1) { tin = addr.slice(4, pipe); realAddress = addr.slice(pipe + 1); }
    else tin = addr.slice(4);
  } else { realAddress = addr; }
  // `tin` here is a supplier's (kept in the address); a customer's is its own field.
  return { ...raw, tin, customer_tin: raw.tin ?? "", realAddress, partnerType: tin ? "supplier" : "customer" };
}

const EMPTY_FORM = { name: "", phone: "", tin: "", email: "", address: "", id_number: "", customer_tin: "", company: "", country: "" };
const PAGE_SIZES = [25, 50, 100, 250];

const inputCls =
  "border border-slate-200 text-gray-800 placeholder:text-gray-400 rounded-lg px-3 py-2 w-full text-sm focus:outline-none focus:ring-2 focus:ring-[#0a66c2]/30 focus:border-[#0a66c2] transition";

// The car-company customer form: one look for every field.
const sectionCls = "text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-3 pb-2 border-b border-slate-100";
const fieldCls = (error?: string) =>
  `h-10 w-full rounded-lg border bg-white px-3 text-sm text-gray-800 placeholder:text-gray-400 transition focus:outline-none focus:ring-2 ${
    error ? "border-red-400 focus:ring-red-500/20" : "border-slate-200 hover:border-slate-300 focus:ring-[#0a66c2]/30 focus:border-[#0a66c2]"}`;

function Field({ label, required, optional, error, className = "", children }: {
  label: string; required?: boolean; optional?: string; error?: string; className?: string; children: React.ReactNode;
}) {
  return (
    // A div, not a <label>: a click in the country list would reopen it.
    <div className={className}>
      <span className="mb-1.5 flex items-baseline gap-1 text-[13px] font-medium text-slate-700">
        {label}
        {required && <span className="text-red-500" aria-hidden="true">*</span>}
        {optional && <span className="text-xs font-normal text-slate-400">({optional})</span>}
      </span>
      {children}
      {error && <span className="mt-1 block text-xs text-red-500">{error}</span>}
    </div>
  );
}

interface Bought { customer_id: string; sales: number; owed: number }

export default function PartnerManagementPage() {
  const { t, layout } = useLanguage();
  // Car companies don't track suppliers: this page is their customer list.
  const isCar = layout === "car";
  const [allPartners, setPartners] = useState<Partner[]>([]);
  const partners = useMemo(
    () => isCar ? allPartners.filter((p) => p.partnerType === "customer") : allPartners,
    [allPartners, isCar],
  );
  const [products, setProducts] = useState<Product[]>([]);
  // What each customer bought and still owes (sales), by customer id.
  const [bought, setBought] = useState<Map<string, Bought>>(new Map());
  // One customer opened from a sale or a car (/partners?open=<id>).
  const [focusId, setFocusId] = useState("");
  const knownLayout = useKnownLayout(); // the skeleton's shape
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [modalMode, setModalMode] = useState<ModalMode>("create");
  const [showModal, setShowModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState("");
  const [form, setForm] = useState(EMPTY_FORM);
  const [errors, setErrors] = useState<FormErrors>({});

  const debouncedSearch = useDebounce(search, 350);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadedOnce = useRef(false);

  // Again once the kind of business is known: car companies load their booked cars.
  useEffect(() => { loadData(loadedOnce.current); loadedOnce.current = true; }, [isCar]); // eslint-disable-line react-hooks/exhaustive-deps
  // Keep figures current without polling hidden tabs.
  useAutoRefresh(() => loadData(true), 60_000, ["supplier", "product", "sale"]);

  function manualRefresh() {
    loadData(true);
  }

  async function downloadTemplate() {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.aoa_to_sheet(isCar ? [
      ["name", "phone", "email", "address"],
      ["Jean Mugisha", "0781234567", "jean.mugisha@example.com", "Musanze"],
    ] : [
      ["name", "phone", "tin", "email", "address"],
      ["INYANGE Industries", "", "123456789", "inyange@example.com", "KN 5 Ave Kigali"],
      ["Jean Mugisha", "0781234567", "", "jean.mugisha@example.com", "Musanze"],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Partners");
    XLSX.writeFile(wb, "partners_template.xlsx");
  }

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const XLSX = await import("xlsx");
      const data = await file.arrayBuffer();
      const wb = XLSX.read(data);
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows: Record<string, string>[] = XLSX.utils.sheet_to_json(ws);
      let imported = 0, failed = 0;
      for (const row of rows) {
        try {
          await partnerRequest("/suppliers", {
            method: "POST",
            body: JSON.stringify({
              name: (row.name || row.Name || "").trim(),
              phone: (row.phone || row.Phone || "").trim() || null,
              email: (row.email || row.Email || "").trim() || null,
              address: encodeAddress(isCar ? "" : (row.tin || row.TIN || "").trim(), (row.address || row.Address || "").trim()) || null,
            }),
          });
          imported++;
        } catch { failed++; }
      }
      e.target.value = "";
      notify(`${t("partners.import_result_prefix")} ${imported} ${t("partners.import_result_suffix")}${failed ? `, ${failed} ${t("partners.import_failed_suffix")}` : ""}.`, failed ? "warning" : "success");
      await loadData(true);
    } catch { notify(t("common.parse_file_failed")); }
  }

  async function exportExcel() {
    const XLSX = await import("xlsx");
    const data = filtered.map((p) => ({
      [t("common.name")]: p.name,
      ...(isCar ? {} : { [t("common.type")]: p.partnerType === "supplier" ? t("partners.supplier_singular") : t("partners.customer_singular") }),
      [t("common.phone")]: p.phone || "",
      ...(isCar ? { [t("partners.id_number")]: p.id_number || "" } : { TIN: p.tin || "" }),
      [t("common.email")]: p.email || "",
      [t("common.address")]: p.realAddress || "",
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Partners");
    XLSX.writeFile(wb, "partners.xlsx");
  }

  async function exportPDF() {
    const { jsPDF } = await import("jspdf");
    const { default: autoTable } = await import("jspdf-autotable");
    const doc = await pdfInLanguage(new jsPDF());
    doc.setFontSize(14);
    doc.text(pt("pdf.partners"), 14, 16);
    autoTable(doc, {
      startY: 22,
      head: [isCar ? [pt("pdf.name"), pt("pdf.phone"), pt("pdf.email")] : [pt("pdf.name"), pt("pdf.type"), pt("pdf.phone"), pt("pdf.tin"), pt("pdf.email")]],
      body: filtered.map((p) => isCar ? [p.name, p.phone || "-", p.email || "-"] : [
        p.name,
        p.partnerType === "supplier" ? pt("pdf.supplier") : pt("pdf.customer"),
        p.phone || "-",
        p.tin || "-",
        p.email || "-",
      ]),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [19, 114, 230] },
    });
    await stampPdf(doc, { kind: "partners", title: pt("pdf.partners"), records: filtered.length });
    doc.save("partners.pdf");
  }

  async function loadData(soft = false) {
    try {
      if (!soft) setLoading(true); else setRefreshing(true);
      const [partnersRes, productsRes, boughtRes] = await Promise.all([
        partnerRequest("/suppliers"),
        itemRequest(isCar ? "/products?status=pending&limit=1000" : "/products").catch(() => null),
        saleRequest("/sales/by-customer").catch(() => null),
      ]);
      const raw: RawPartner[] = partnersRes?.data?.items ?? partnersRes?.data ?? [];
      setPartners(raw.map(decodePartner));
      setProducts(productsRes?.data?.items || []);
      if (Array.isArray(boughtRes?.data)) setBought(new Map((boughtRes.data as Bought[]).map((b) => [b.customer_id, b])));
      setLastUpdated(new Date());
    } catch (err) { console.error(err); }
    finally { setLoading(false); setRefreshing(false); }
  }

  function validate(data = form): boolean {
    const err: FormErrors = {};
    const tin = data.tin.trim(), phone = data.phone.trim();
    if (!data.name.trim()) err.name = t("partners.err_name_required");
    // A car company's customer: everything printed on the proforma is needed.
    if (isCar) {
      if (!phone) err.phone = t("common.required");
      if (!data.address.trim()) err.address = t("common.required");
      if (!data.id_number.trim()) err.id_number = t("common.required");
      if (!data.country.trim()) err.country = t("common.required");
      else if (!matchCountry(data.country)) err.country = t("country.pick_from_list");
    }
    if (!tin && !phone) { if (!isCar) err.contact = t("partners.err_contact_required"); }
    else {
      if (tin && !/^\d{9}$/.test(tin)) err.tin = t("partners.err_tin_digits");
      else if (tin) {
        const dup = allPartners.find((p) => p.tin === tin && p.id !== editingId);
        if (dup) err.tin = `${t("partners.err_tin_dup_prefix")} "${dup.name}"`;
      }
      if (phone && !/^\d{10}$/.test(phone.replace(/\s/g, ""))) err.phone = t("partners.err_phone_digits");
      else if (phone) {
        const norm = phone.replace(/\s/g, "");
        const dup = allPartners.find((p) => p.phone?.replace(/\s/g, "") === norm && p.id !== editingId);
        if (dup) err.phone = `${t("partners.err_phone_dup_prefix")} "${dup.name}"`;
      }
    }
    if (data.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) err.email = t("common.invalid_email");
    if (data.customer_tin.trim() && !/^\d{9}$/.test(data.customer_tin.replace(/\s/g, ""))) err.customer_tin = t("company.err_tin");
    setErrors(err);
    return Object.keys(err).length === 0;
  }

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const updated = { ...form, [e.target.name]: e.target.value };
    setForm(updated); validate(updated);
  }

  // Most customers are local: a car company's new customer starts in Rwanda.
  function openCreateModal() { setForm(isCar ? { ...EMPTY_FORM, country: "Rwanda" } : EMPTY_FORM); setErrors({}); setEditingId(null); setModalMode("create"); setShowModal(true); }
  function openEditModal(p: Partner) {
    setForm({
      name: p.name, phone: p.phone ?? "", tin: p.tin ?? "", email: p.email ?? "", address: p.realAddress ?? "", id_number: p.id_number ?? "",
      customer_tin: p.customer_tin ?? "", company: p.company ?? "", country: p.country ?? "",
    });
    setErrors({}); setEditingId(p.id); setModalMode("edit"); setShowModal(true);
  }
  function closeModal() { setShowModal(false); setForm(EMPTY_FORM); setErrors({}); setEditingId(null); }

  const buildPayload = () => ({
    name: form.name.trim(), phone: form.phone.trim() || null,
    email: form.email.trim() || null, address: encodeAddress(form.tin, form.address) || null,
    // Car companies record their customers' ID / passport number, TIN,
    // company and country — the details printed on proformas.
    ...(isCar ? {
      id_number: form.id_number.trim() || null,
      tin: form.customer_tin.replace(/\s/g, "") || null,
      company: form.company.trim() || null,
      country: matchCountry(form.country) ?? (form.country.trim() || null),
    } : {}),
  });

  async function createPartner() {
    if (!validate()) return;
    try { setSubmitting(true); await partnerRequest("/suppliers", { method: "POST", body: JSON.stringify(buildPayload()) }); closeModal(); await loadData(true); }
    catch (err) { notify(`${t("partners.err_create_prefix")} ${err instanceof Error ? err.message : t("common.unknown_error")}`); }
    finally { setSubmitting(false); }
  }

  async function updatePartner() {
    if (!validate() || !editingId) return;
    try { setSubmitting(true); await partnerRequest(`/suppliers/${editingId}`, { method: "PUT", body: JSON.stringify(buildPayload()) }); closeModal(); await loadData(true); }
    catch (err) { notify(`${t("partners.err_update_prefix")} ${err instanceof Error ? err.message : t("common.unknown_error")}`); }
    finally { setSubmitting(false); }
  }

  async function deletePartner(id: string) {
    if (!(await askConfirm({ message: t("common.confirm_delete"), danger: true }))) return;
    try { setDeletingId(id); await partnerRequest(`/suppliers/${id}`, { method: "DELETE" }); await loadData(true); }
    catch (err) { notify(`${t("common.delete_failed_prefix")} ${err instanceof Error ? err.message : t("common.unknown_error")}`); }
    finally { setDeletingId(""); }
  }

  const supplierItemCount = useMemo(() => {
    const c: Record<string, number> = {};
    products.forEach((p) => { if (p.supplier_id) c[p.supplier_id] = (c[p.supplier_id] || 0) + 1; });
    return c;
  }, [products]);

  const filtered = useMemo(() => {
    if (focusId) return partners.filter((p) => p.id === focusId);
    const q = debouncedSearch.toLowerCase();
    return partners
      .filter((p) => p.name?.toLowerCase().includes(q) || p.phone?.includes(q) || p.tin?.includes(q) || p.email?.toLowerCase().includes(q) || p.id_number?.toLowerCase().includes(q))
      .filter((p) => typeFilter === "all" || p.partnerType === typeFilter);
  }, [partners, debouncedSearch, typeFilter, focusId]);

  // Car companies: the cars each customer has booked now, and what is left to pay on them.
  const bookedBy = useMemo(() => {
    const m = new Map<string, { cars: number; balance: number }>();
    if (isCar) products.forEach((p) => {
      const a = parseAttributes(p.attributes);
      if (!a.buyer_customer_id) return;
      const b = m.get(a.buyer_customer_id) ?? { cars: 0, balance: 0 };
      m.set(a.buyer_customer_id, { cars: b.cars + 1, balance: b.balance + depositSummary(a, p.selling_price ?? 0).balance });
    });
    return m;
  }, [isCar, products]);
  /** A customer's cars and sales, as a link to them, and what they owe. */
  function activity(id: string) {
    const b = bookedBy.get(id), s = bought.get(id);
    const owes = (b?.balance ?? 0) + (s?.owed ?? 0);
    const parts = [b?.cars && t("partners.booked_n").replace("{n}", String(b.cars)), s?.sales && t("partners.bought_n").replace("{n}", String(s.sales))].filter(Boolean);
    return {
      link: parts.length
        ? <Link href={`/sales?customer=${id}`} title={t("partners.see_sales")} className="whitespace-nowrap text-xs font-medium text-[#0a66c2] hover:underline">{parts.join(" · ")}</Link>
        : <span className="text-slate-300 text-xs">-</span>,
      owes: owes > 0 ? <span className="whitespace-nowrap text-xs font-semibold tabular-nums text-amber-600">{Math.round(owes).toLocaleString()}</span> : <span className="text-slate-300 text-xs">-</span>,
    };
  }

  const totalPages = Math.ceil(filtered.length / pageSize);
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);


  const stats = useMemo(() => {
    const suppliers = partners.filter((p) => p.partnerType === "supplier");
    const customers = partners.filter((p) => p.partnerType === "customer");
    return {
      total: partners.length, suppliers: suppliers.length, customers: customers.length,
      itemsSupplied: products.filter((p) => p.supplier_id).length,
      activeSuppliers: suppliers.filter((s) => (supplierItemCount[s.id] || 0) > 0).length,
    };
  }, [partners, products, supplierItemCount]);

  const previewType = form.tin.trim() ? "supplier" : form.phone.trim() ? "customer" : null;

  usePageLoading(loading);
  if (loading) return <PartnersSkeleton isCar={knownLayout === "car"} />;

  return (
    <div className="min-h-screen">
      <div className="max-w-7xl mx-auto px-3 sm:px-5 py-3 sm:py-4 compact:max-w-[1480px] compact:py-1.5 hgv-mini">

        <DeepLink keys={["open", "new"]} onParams={(q) => {
          const id = q.get("open");
          if (id) { setFocusId(id); setPage(1); }
          if (q.get("new") === "1") openCreateModal();
        }} />

        {/* HEADER BANNER */}
        <div
          className="hgv-surface hgv-mini-head relative rounded-2xl mb-2 overflow-hidden"
        >

          {/* Row 1: icon+title · actions */}
          <div className="hgv-mini-row relative flex items-center gap-3 px-4 pt-3 pb-2">
            <div className="flex items-center gap-2.5 min-w-0 mr-auto">
              <div className="w-8 h-8 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
                <Users size={15} className="text-white" strokeWidth={2} />
              </div>
              <div>
                <p className="compact:hidden text-[11px] font-semibold text-blue-200 uppercase tracking-widest leading-none">{t("nav.partners")}</p>
                <h1 className="text-base font-extrabold text-white leading-tight tracking-tight">{t("partners.title")}</h1>
              </div>
              <LiveDot updated={lastUpdated} />
            </div>
            <div className="hgv-mini-actions flex items-center gap-1.5 shrink-0">
              <button onClick={manualRefresh} disabled={refreshing} title={t("common.refresh")}
                className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 flex items-center justify-center text-white transition-all disabled:opacity-40">
                <RefreshCw size={12} className={refreshing ? "animate-spin" : ""} />
              </button>
              <button onClick={openCreateModal}
                className="flex items-center gap-1.5 bg-white text-[#0a66c2] px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-blue-50 active:scale-95 transition-all shadow-lg shadow-black/20">
                <Plus size={12} strokeWidth={3} /> {t("partners.add")}
              </button>
            </div>
          </div>

          {/* Row 2: live indicator */}
          <div className="compact:hidden relative flex items-center gap-1.5 px-4 pb-2">
            <p className="text-[11px] text-blue-100/70 flex-1">
              {t("common.live")} · <span className="font-semibold text-white/80">{partners.length.toLocaleString()} {t("partners.count_label")}</span>
              {lastUpdated && <span className="ml-1 text-blue-200/50">· {t("common.updated")} {lastUpdated.toLocaleTimeString()}</span>}
            </p>
          </div>

          {/* Row 3: search + filter */}
          <div className="hgv-mini-row relative flex gap-2 px-4 pb-3">
            <div className="hgv-search hgv-page-search">
              <Search size={16} className="hgv-search-icon" />
              <input value={search} onChange={(e) => { setSearch(e.target.value); setFocusId(""); setPage(1); }} placeholder={t("partners.search")}
                className="hgv-search-input" />
              {search && (
                <button onClick={() => setSearch("")} className="hgv-search-clear">
                  <X size={14} />
                </button>
              )}
            </div>
            {!isCar && <div className="hgv-filter">
              <Filter size={14} className="shrink-0" />
              <select value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}
                >
                <option value="all" className="text-gray-800">{t("partners.all")}</option>
                <option value="supplier" className="text-gray-800">{t("partners.suppliers")}</option>
                <option value="customer" className="text-gray-800">{t("partners.customers")}</option>
              </select>
              <ChevronDown size={14} className="shrink-0" />
            </div>}
          </div>
        </div>

        {/* STAT CARDS */}
        <div className="hgv-stat-row grid grid-cols-2 sm:grid-cols-5 gap-1.5 mb-2">
          {(isCar ? [
            { label: t("partners.total"),            value: stats.total,           color: "text-slate-900" },
          ] : [
            { label: t("partners.total"),            value: stats.total,           color: "text-slate-900" },
            { label: t("partners.suppliers"),         value: stats.suppliers,       color: "text-slate-900" },
            { label: t("partners.customers"),         value: stats.customers,       color: "text-slate-900" },
            { label: t("partners.active_suppliers"),  value: stats.activeSuppliers, color: "text-slate-900" },
            { label: t("partners.items_supplied"),    value: stats.itemsSupplied,   color: "text-slate-900" },
          ]).map((card) => (
            <div key={card.label} className={`bg-white rounded-lg border border-slate-200 px-2.5 py-2 ${!isZero(card.value) && /amber|red/.test(card.color) ? "hgv-warn" : ""}`}>
              <div className="flex items-center gap-1 mb-1">
                <p className="text-[11px] font-medium text-slate-500 leading-none truncate">{card.label}</p>
              </div>
              <p className={`text-xl font-bold leading-none tabular-nums ${isZero(card.value) ? "text-slate-900" : card.color}`}>{card.value}</p>
            </div>
          ))}
        </div>

        {focusId && (
          <div className="mb-2 flex items-center justify-between gap-3 rounded-data border border-ink/30 bg-ink-soft px-3 py-1 text-xs">
            <span className="font-semibold text-ink">{t("partners.open_one")}</span>
            <button onClick={() => setFocusId("")} className="rounded-full bg-ink px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-ink-dark">{t("items.show_all")}</button>
          </div>
        )}

        {/* TABLE */}
        <div className="hgv-rows bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-1.5 border-b border-slate-100 bg-slate-50/60">
            <p className="text-[11px] text-slate-500">
              {t("common.showing")} <span className="font-semibold text-slate-700">{paginated.length}</span> {t("common.of")} <span className="font-semibold text-slate-700">{filtered.length}</span> {t("partners.count_label")}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              {(debouncedSearch || typeFilter !== "all") && (
                <button onClick={() => { setSearch(""); setTypeFilter("all"); setPage(1); }}
                  className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-600 transition mr-1">
                  <X size={10} /> {t("common.clear_filters")}
                </button>
              )}
              <button onClick={downloadTemplate} title={t("common.download_template")}
                className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 transition">
                <Download size={10} /> {t("common.template")}
              </button>
              <button onClick={() => fileInputRef.current?.click()} title={t("partners.import_tooltip")}
                className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 transition">
                <Upload size={10} /> {t("common.import")}
              </button>
              <button onClick={exportExcel} title={t("common.export_excel")}
                className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 transition">
                <FileSpreadsheet size={10} /> Excel
              </button>
              <button onClick={exportPDF} title={t("common.export_pdf")}
                className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 transition">
                <FileText size={10} /> PDF
              </button>
            </div>
          </div>
          <input ref={fileInputRef} type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={handleImport} />

          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  {(isCar
                    ? [t("common.name"), t("common.phone"), t("partners.id_number"), t("partners.col_activity"), t("partners.owes"), t("common.email"), t("common.address"), ""]
                    : [t("common.name"), t("common.type"), t("common.phone"), "TIN", t("common.email"), t("partners.items_supplied"), t("partners.col_activity"), t("partners.owes"), ""]
                  ).map((h) => (
                    <th key={h} className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {paginated.map((p) => {
                  const isSupplier = p.partnerType === "supplier";
                  const act = activity(p.id);
                  const itemCount = isSupplier ? (supplierItemCount[p.id] || 0) : null;
                  return (
                    <tr key={p.id} className="group border-b border-slate-50 last:border-0 hover:bg-slate-50/70 transition-colors">
                      <td className="px-3 py-1.5">
                        <p title={p.name} className="font-semibold text-slate-800 text-xs leading-tight compact:inline-block compact:max-w-[16rem] compact:truncate compact:align-bottom">{p.name}</p>
                        <p className="text-[11px] text-slate-400 font-mono compact:ml-1.5 compact:inline">{p.id?.slice(0, 8)}</p>
                      </td>
                      {!isCar && <td className="px-3 py-1.5">
                        <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[11px] font-semibold ${isSupplier ? "bg-[#D5E8FB] text-[#0a66c2]" : "bg-slate-100 text-slate-600"}`}>
                          {isSupplier ? <Building2 size={9} /> : <UserCheck size={9} />}
                          {isSupplier ? t("partners.suppliers") : t("partners.customers")}
                        </span>
                      </td>}
                      <td className="px-3 py-1.5">
                        {p.phone
                          ? <div className="flex items-center gap-1 text-xs text-slate-600"><Phone size={11} className="text-slate-400 shrink-0" />{p.phone}</div>
                          : <span className="text-slate-300 text-xs">-</span>}
                      </td>
                      {isCar && <td className="px-3 py-1.5 font-mono text-xs text-slate-700">
                        {p.id_number || <span className="text-slate-300">-</span>}
                      </td>}
                      {isCar && <>
                        <td className="px-3 py-1.5">{act.link}</td>
                        <td className="px-3 py-1.5">{act.owes}</td>
                      </>}
                      {!isCar && <td className="px-3 py-1.5">
                        {p.tin
                          ? <span className="font-mono text-[11px] bg-[#EBF2FD] text-[#0a66c2] px-1.5 py-0.5 rounded-md">{p.tin}</span>
                          : <span className="text-slate-300 text-xs">-</span>}
                      </td>}
                      <td className="px-3 py-1.5">
                        {p.email
                          ? <div className="flex items-center gap-1 text-xs text-slate-600"><Mail size={11} className="text-slate-400 shrink-0" /><span className="truncate max-w-32">{p.email}</span></div>
                          : <span className="text-slate-300 text-xs">-</span>}
                      </td>
                      {isCar ? (
                        <td className="px-3 py-1.5 text-xs text-slate-600 max-w-48 truncate">{p.realAddress || <span className="text-slate-300">-</span>}</td>
                      ) : <td className="px-3 py-1.5">
                        {isSupplier ? (
                          <div className="flex items-center gap-1">
                            <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[11px] font-semibold ${itemCount && itemCount > 0 ? "bg-slate-100 text-slate-800" : "bg-slate-50 text-slate-400"}`}>
                              <Package size={9} />{itemCount} {t("partners.item_word")}
                            </span>
                            {itemCount === 0 && (
                              <Link href="/purchases" className="text-[11px] text-[#0a66c2] hover:underline flex items-center gap-0.5"><ShoppingCart size={10} /> {t("common.buy")}</Link>
                            )}
                          </div>
                        ) : <span className="text-slate-300 text-xs">-</span>}
                      </td>}
                      {!isCar && <>
                        <td className="px-3 py-1.5">{act.link}</td>
                        <td className="px-3 py-1.5">{act.owes}</td>
                      </>}
                      <td className="px-3 py-1.5">
                        <div className="flex items-center justify-center gap-1 ">
                          {!isSupplier && (
                            <Link href={`/sales?new=1&customer=${p.id}`} title={t("partners.sell_to")} aria-label={t("partners.sell_to")}
                              className="p-1 rounded text-[#0a66c2] hover:bg-blue-50 transition"><ShoppingCart size={11} /></Link>
                          )}
                          <button onClick={() => openEditModal(p)} title={t("common.edit")}
                            className="p-1 rounded bg-[#EBF2FD] hover:bg-[#D5E8FB] text-[#0a66c2] transition"><Pencil size={11} /></button>
                          <button onClick={() => deletePartner(p.id)} disabled={deletingId === p.id} title={t("common.delete")}
                            className="p-1 rounded text-slate-500 hover:bg-red-50 hover:text-red-600 transition disabled:opacity-40"><Trash2 size={11} /></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {paginated.length === 0 && (
            <div className="flex flex-col items-center justify-center py-12 text-slate-400">
              <div className="w-14 h-14 rounded-2xl bg-slate-100 flex items-center justify-center mb-4"><Activity size={28} className="opacity-40" /></div>
              <p className="font-semibold text-slate-500 text-sm">{t("partners.no_partners")}</p>
              <p className="text-xs mt-1.5 text-slate-400">{search || typeFilter !== "all" ? t("common.try_adjust_filters") : t("partners.add_first")}</p>
              {!search && typeFilter === "all" && (
                <button onClick={openCreateModal} className="mt-5 flex items-center gap-1.5 bg-[#0a66c2] text-white text-sm font-semibold px-5 py-2.5 rounded-xl hover:opacity-90 transition">
                  <Plus size={14} /> {t("partners.add")}
                </button>
              )}
            </div>
          )}

          <Pagination page={page} totalPages={totalPages} total={filtered.length}
            pageSize={pageSize} pageSizes={PAGE_SIZES} onPage={setPage} onPageSize={setPageSize} />
        </div>

        {showModal && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-2xl w-full max-w-xl shadow-2xl max-h-[90dvh] flex flex-col">
              <div className="flex justify-between items-center px-4 sm:px-6 py-4 border-b border-slate-100 shrink-0">
                <div>
                  <h2 className="text-base font-semibold text-slate-800">{modalMode === "edit" ? t("partners.edit_title") : t("partners.add_title")}</h2>
                  {isCar && <p className="text-xs text-slate-500 mt-0.5">{t("customer.form_hint")}</p>}
                  {!isCar && previewType && <p className="text-xs text-slate-400 mt-0.5">{t("partners.save_as_prefix")} <span className={`font-semibold ${previewType === "supplier" ? "text-[#0a66c2]" : "text-slate-600"}`}>{previewType === "supplier" ? t("partners.supplier_singular") : t("partners.customer_singular")}</span></p>}
                </div>
                <button onClick={closeModal} className="p-2 rounded-lg hover:bg-slate-100 text-slate-400 transition"><X size={17} /></button>
              </div>
              {isCar ? (
                // Car companies: what the proforma prints about the buyer, in three groups.
                <div className="px-4 sm:px-6 py-5 overflow-y-auto flex-1 space-y-6">
                  <section>
                    <h3 className={sectionCls}>{t("customer.section_contact")}</h3>
                    <div className="grid sm:grid-cols-2 gap-x-4 gap-y-4">
                      <Field label={t("common.name")} required error={errors.name} className="sm:col-span-2">
                        <input name="name" autoFocus placeholder={t("partners.name_placeholder")} value={form.name} className={fieldCls(errors.name)} onChange={handleChange} />
                      </Field>
                      <Field label={t("common.phone")} required error={errors.phone}>
                        <input name="phone" type="tel" inputMode="numeric" placeholder="07XXXXXXXX" value={form.phone} maxLength={10} className={fieldCls(errors.phone)} onChange={handleChange} />
                      </Field>
                      <Field label={t("common.email")} optional={t("common.optional")} error={errors.email}>
                        <input name="email" type="email" placeholder="email@example.com" value={form.email} className={fieldCls(errors.email)} onChange={handleChange} />
                      </Field>
                    </div>
                  </section>

                  <section>
                    <h3 className={sectionCls}>{t("customer.section_identity")}</h3>
                    <div className="grid sm:grid-cols-2 gap-x-4 gap-y-4">
                      <Field label={t("partners.id_number")} required error={errors.id_number}>
                        <input name="id_number" placeholder="1 1990 8 0000000 0 00" value={form.id_number} className={`${fieldCls(errors.id_number)} font-mono tracking-wide`} onChange={handleChange} />
                      </Field>
                      <Field label={t("proforma.country")} required error={errors.country}>
                        <CountryPicker name="country" placeholder={t("country.search")} value={form.country} invalid={!!errors.country}
                          onChange={(country) => { const updated = { ...form, country }; setForm(updated); validate(updated); }} />
                      </Field>
                      <Field label={t("common.address")} required error={errors.address} className="sm:col-span-2">
                        <input name="address" placeholder="Kigali, Gasabo, Kimironko" value={form.address} className={fieldCls(errors.address)} onChange={handleChange} />
                      </Field>
                    </div>
                  </section>

                  <section>
                    <h3 className={sectionCls}>{t("customer.section_business")} <span className="normal-case tracking-normal font-normal text-slate-400">({t("common.optional")})</span></h3>
                    <div className="grid sm:grid-cols-2 gap-x-4 gap-y-4">
                      <Field label={t("customer.company")} error={undefined}>
                        <input name="company" value={form.company} className={fieldCls()} onChange={handleChange} />
                      </Field>
                      <Field label="TIN" error={errors.customer_tin}>
                        <input name="customer_tin" placeholder="123456789" inputMode="numeric" maxLength={11} value={form.customer_tin} className={`${fieldCls(errors.customer_tin)} font-mono tracking-wide`} onChange={handleChange} />
                      </Field>
                    </div>
                  </section>
                </div>
              ) : (
              <div className="px-4 sm:px-6 py-4 sm:py-5 space-y-4 overflow-y-auto flex-1">
                <div className="bg-slate-50 border border-slate-100 rounded-lg px-3 py-2 text-xs text-slate-500">
                  {t("partners.tin_supplier")} &nbsp;·&nbsp; {t("partners.phone_customer")}
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">{t("common.name")} <span className="text-red-400">*</span></label>
                  <input name="name" placeholder={t("partners.name_placeholder")} value={form.name} className={inputCls} onChange={handleChange} />
                  {errors.name && <p className="text-red-500 text-xs mt-1">{errors.name}</p>}
                </div>
                <div className="grid md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1"><span className="flex items-center gap-1"><Phone size={12} /> {t("common.phone")}</span></label>
                    <input name="phone" placeholder="07XXXXXXXX" value={form.phone} maxLength={10} className={inputCls} onChange={handleChange} />
                    {errors.phone && <p className="text-red-500 text-xs mt-1">{errors.phone}</p>}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1"><span className="flex items-center gap-1"><Building2 size={12} /> TIN <span className="text-[#0a66c2]">({t("partners.supplier_singular")})</span></span></label>
                    <input name="tin" placeholder={t("partners.tin_placeholder")} value={form.tin} maxLength={9} className={`${inputCls} font-mono`} onChange={handleChange} />
                    {errors.tin && <p className="text-red-500 text-xs mt-1">{errors.tin}</p>}
                  </div>
                </div>
                {errors.contact && <p className="text-red-500 text-xs">{errors.contact}</p>}
                <div className="grid md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1"><span className="flex items-center gap-1"><Mail size={12} /> {t("common.email")}</span></label>
                    <input name="email" placeholder="email@example.com" value={form.email} className={inputCls} onChange={handleChange} />
                    {errors.email && <p className="text-red-500 text-xs mt-1">{errors.email}</p>}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1"><span className="flex items-center gap-1"><MapPin size={12} /> {t("common.address")}</span></label>
                    <input name="address" placeholder={t("partners.address_placeholder")} value={form.address} className={inputCls} onChange={handleChange} />
                    {errors.address && <p className="text-red-500 text-xs mt-1">{errors.address}</p>}
                  </div>
                </div>
              </div>
              )}
              <div className="flex justify-end gap-2.5 px-4 sm:px-6 py-4 border-t border-slate-100 shrink-0">
                <button onClick={closeModal} className="px-4 py-2 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 transition">{t("common.cancel")}</button><button onClick={modalMode === "edit" ? updatePartner : createPartner} disabled={submitting}
                  className="px-5 py-2 rounded-lg bg-[#0a66c2] text-white text-sm font-semibold hover:bg-[#004182] transition disabled:opacity-60">
                  {submitting ? (modalMode === "edit" ? t("common.saving") : t("common.adding")) : (modalMode === "edit" ? t("common.save") : t("partners.add"))}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

