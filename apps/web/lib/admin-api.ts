import type { BusinessLayout } from "@/lib/business-layout";
import { authFetch } from "@/lib/session";
import { AUTH_API } from "@/lib/api-config";
import type { ActivityDetail } from "@/lib/activity";


async function adminRequest(endpoint: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");

  const res = await authFetch(`${AUTH_API}${endpoint}`, { ...options, headers });

  if (res.status === 401) {
    // authFetch has already ended the session if the server refused to renew
    // it; reaching here means the renewal couldn't be made (offline, server
    // restarting), so keep the user signed in and let them retry.
    throw new Error("Couldn't reach Higoverse. Check your connection and try again.");
  }
  if (res.status === 403) throw new Error("Admin access required.");
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = text;
    try {
      const body = JSON.parse(text);
      const detail = body?.detail;
      if (typeof detail === "string") message = detail;
      else if (typeof detail?.message === "string") message = detail.message;
      // Pydantic prefixes its own checks with "Value error, ".
      else if (Array.isArray(detail) && detail[0]?.msg) message = detail.map((d) => String(d.msg).replace(/^Value error, /, "")).join("; ");
    } catch { /* not JSON, use raw text */ }
    throw new Error(message || `Admin API error: ${res.status}`);
  }
  if (res.status === 204 || res.headers.get("content-length") === "0") return null;
  const text = await res.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

export interface AdminStats {
  total_users: number;
  active_users: number;
  inactive_users: number;
  total_shops: number;
  active_shops: number;
  inactive_shops: number;
  online_shops: number;
}

export interface AdminShop {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  /** RRA TIN, 9 digits (older shops: read from their address). */
  tin?: string | null;
  address?: string;
  description?: string;
  logo_url?: string;
  layout?: string;
  /** Taxes it is registered for, as in TaxClient.tax_types. */
  tax_types?: string[];
  tax_dates?: TaxDates;
  is_active: boolean;
  email_verified: boolean;
  owner_email: string | null;
  user_count: number;
  created_at: string | null;
  updated_at: string | null;
  last_seen_at: string | null;
}

export interface AdminUser {
  id: string;
  email: string;
  name?: string | null;
  role: string;
  permissions?: string[];
  is_active: boolean;
  shop_id: string | null;
  shop_name: string | null;
  created_at: string | null;
  /** When they last signed in or renewed their session. */
  last_active_at?: string | null;
  /** Set by Higoverse's own people on their profile. */
  phone?: string | null;
  job_title?: string | null;
  photo?: string | null;
}

// A company's people. Keep in sync with SHOP_ROLES in
// backend/auth-service/app/api/v1/admin.py. "admin" (the platform admin) is
// never given to anyone in a company.
export const STAFF_ROLES = ["owner", "manager", "cashier", "storekeeper", "accountant"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export interface CreateShopPayload {
  shop_name: string;
  phone: string;
  tin: string;
  owner_email?: string;
  owner_password?: string;
  owner_name?: string;
  address?: string;
  description?: string;
  logo_url?: string;
  layout?: BusinessLayout;
}

export async function createShop(payload: CreateShopPayload): Promise<{ shop_id: string; shop_name: string; owner_email: string }> {
  const res = await adminRequest("/api/v1/admin/shops", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return res?.data;
}

export async function getAdminStats(): Promise<AdminStats> {
  const res = await adminRequest("/api/v1/admin/stats");
  return res?.data;
}

export async function getAdminShops(): Promise<AdminShop[]> {
  const res = await adminRequest("/api/v1/admin/shops");
  const all: AdminShop[] = res?.data ?? [];
  // Hide shops whose owner email was scrambled (user deleted) or whose own email was scrambled
  return all.filter(
    (s) =>
      !s.owner_email?.startsWith("_deleted_") &&
      !s.email?.startsWith("_deleted_"),
  );
}

export interface UpdateShopPayload {
  name?: string;
  phone?: string;
  tin?: string;
  address?: string;
  description?: string;
  logo_url?: string;
  layout?: BusinessLayout;
  tax_types?: string[];
  tax_dates?: TaxDates;
}

export async function updateShop(shopId: string, payload: UpdateShopPayload): Promise<AdminShop> {
  const res = await adminRequest(`/api/v1/admin/shops/${shopId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
  return res?.data;
}

export async function toggleShop(shopId: string): Promise<AdminShop> {
  const res = await adminRequest(`/api/v1/admin/shops/${shopId}/toggle`, { method: "PATCH" });
  return res?.data;
}

export async function verifyShopEmail(shopId: string): Promise<AdminShop> {
  const res = await adminRequest(`/api/v1/admin/shops/${shopId}/verify-email`, { method: "PATCH" });
  return res?.data;
}

export async function deleteShop(shopId: string): Promise<void> {
  await adminRequest(`/api/v1/admin/shops/${shopId}`, { method: "DELETE" });
}

export async function getAdminUsers(): Promise<AdminUser[]> {
  const res = await adminRequest("/api/v1/admin/users");
  return res?.data ?? [];
}

export interface CreateShopUserPayload {
  shop_id: string;
  email: string;
  password: string;
  name?: string;
  role: StaffRole;
}

export async function createShopUser(payload: CreateShopUserPayload): Promise<AdminUser> {
  const res = await adminRequest("/api/v1/admin/users", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return res?.data;
}

/** The signed-in Higoverse person's own profile (admin or staff). */
export interface HvProfile {
  name: string | null; email: string; role: string;
  job_title: string | null; phone: string | null;
  /** Small square JPEG (data URL). */
  photo: string | null;
}

export async function getMyProfile(): Promise<HvProfile> {
  return (await adminRequest("/api/v1/admin/profile")).data;
}

export async function saveMyProfile(changes: Partial<Pick<HvProfile, "name" | "job_title" | "phone" | "photo">>): Promise<HvProfile> {
  return (await adminRequest("/api/v1/admin/profile", { method: "PUT", body: JSON.stringify(changes) })).data;
}

/** Whether this Higoverse person may change tax clients: the admin, or an
 *  employee the admin allowed (EDIT_CLIENTS in auth-service core/permissions.py). */
export function canEditClients(u: Pick<AdminUser, "role" | "permissions"> | undefined): boolean {
  return u?.role === "admin" || (u?.role === "hv_staff" && !!u.permissions?.includes("clients.edit"));
}

/** Whether this Higoverse person may record what tax clients paid: the admin,
 *  or an employee the admin allowed (TAX_PAYMENTS in core/permissions.py). */
export function canRecordTaxPayments(u: Pick<AdminUser, "role" | "permissions"> | undefined): boolean {
  return u?.role === "admin" || (u?.role === "hv_staff" && !!u.permissions?.includes("income.tax"));
}

/** Adds one of Higoverse's own employees (role hv_staff, no company). */
export async function createHvStaff(payload: { name: string; email: string; password: string; can_edit_clients?: boolean; can_record_tax_payments?: boolean }): Promise<AdminUser> {
  const res = await adminRequest("/api/v1/admin/staff", { method: "POST", body: JSON.stringify(payload) });
  return res?.data;
}

export async function toggleUser(userId: string): Promise<AdminUser> {
  const res = await adminRequest(`/api/v1/admin/users/${userId}/toggle`, { method: "PATCH" });
  return res?.data;
}

/** Sets a new password for any user (signs them out everywhere). */
export async function setUserPassword(userId: string, newPassword: string): Promise<void> {
  await adminRequest(`/api/v1/admin/users/${userId}/password`, {
    method: "PATCH",
    body: JSON.stringify({ new_password: newPassword }),
  });
}

export async function updateUserRole(userId: string, role: string): Promise<AdminUser> {
  const res = await adminRequest(`/api/v1/admin/users/${userId}/role`, {
    method: "PATCH",
    body: JSON.stringify({ role }),
  });
  return res?.data;
}

export async function deleteUser(userId: string): Promise<void> {
  await adminRequest(`/api/v1/admin/users/${userId}`, { method: "DELETE" });
}

/** A user's name or email (nothing else). */
export async function updateUser(userId: string, payload: { name?: string | null; email?: string; can_edit_clients?: boolean; can_record_tax_payments?: boolean }): Promise<AdminUser> {
  const res = await adminRequest(`/api/v1/admin/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
  return res?.data;
}

// ── How the companies are doing ───────────────────────────────────────────────
export type CompanyHealth = "active" | "slowing" | "new" | "dormant" | "inactive";
export const COMPANY_HEALTH: CompanyHealth[] = ["active", "slowing", "new", "dormant", "inactive"];

export interface CompanySetup {
  profile: boolean; logo: boolean; email: boolean; products: boolean; first_sale: boolean; team: boolean;
}

/** One company's use of Higoverse: counts and dates only, never money. */
export interface CompanyInsight {
  shop_id: string;
  health: CompanyHealth;
  products: number;
  sales_total: number;
  sales_30d: number;
  sales_prev_30d: number;
  sales_7d: number;
  purchases: number;
  expenses: number;
  proformas: number;
  records_30d: number;
  staff: number;
  first_sale_month: string | null;
  last_sale_at: string | null;
  last_record_at: string | null;
  last_activity_at: string | null;
  /** Sales recorded in each of the last 12 months (oldest first). */
  monthly_sales: number[];
  setup: CompanySetup;
}

export interface PlatformMonth {
  month: string; // YYYY-MM
  new_shops: number;
  new_users: number;
  sales: number;
  active_shops: number;
  total_shops: number;
}

export interface AdminInsights {
  generated_at: string;
  months: string[];
  health: Partial<Record<CompanyHealth, number>>;
  companies: CompanyInsight[];
  timeline: PlatformMonth[];
  totals: { sales_30d: number; sales_prev_30d: number; products: number; with_first_sale: number };
}

export async function getAdminInsights(): Promise<AdminInsights> {
  const res = await adminRequest("/api/v1/admin/insights");
  return res?.data;
}

export interface AuditEntry {
  id: string;
  at: string | null;
  admin_email: string | null;
  action: string;
  target_type: "shop" | "user" | "client";
  target_id: string | null;
  target_label: string | null;
  detail: Record<string, unknown>;
}

export async function getAdminAudit(opts: { limit?: number; targetId?: string } = {}): Promise<AuditEntry[]> {
  const q = new URLSearchParams({ limit: String(opts.limit ?? 300) });
  if (opts.targetId) q.set("target_id", opts.targetId);
  const res = await adminRequest(`/api/v1/admin/audit?${q}`);
  return res?.data ?? [];
}

// ── The system log: what everyone did (platform admin only) ───────────────

export interface SystemLogEntry {
  id: string;
  at: string;
  action: "login" | "login_failed" | "logout" | "password" | "denied" | "page" | "download" | "print" | "write";
  detail: ActivityDetail;
  ip: string | null;
  device: string | null;
  role: string | null;
  user_id: string;
  user_email: string | null;
  user_name: string | null;
  shop_id: string | null;
  shop_name: string | null;
}

export interface SystemLogPerson {
  user_id: string; user_email: string | null; user_name: string | null;
  shop_id: string | null; shop_name: string | null; role: string | null;
  events: number; last_at: string | null; last_login: string | null;
  logins: number; failed: number; pages: number; downloads: number; prints: number; changes: number; denied: number;
}

export interface SystemLogFilter {
  shopId?: string; userId?: string; role?: string; action?: string;
  from?: string; to?: string; q?: string;
}

function logQuery(f: SystemLogFilter, extra: Record<string, string> = {}) {
  const q = new URLSearchParams(extra);
  if (f.shopId) q.set("shop_id", f.shopId);
  if (f.userId) q.set("user_id", f.userId);
  if (f.role) q.set("role", f.role);
  if (f.action) q.set("action", f.action);
  if (f.from) q.set("from", f.from);
  if (f.to) q.set("to", f.to);
  if (f.q) q.set("q", f.q);
  return q;
}

/** Everyone's activity, newest first. */
export async function getSystemLog(f: SystemLogFilter & { before?: string; limit?: number } = {}): Promise<{ items: SystemLogEntry[]; more: boolean }> {
  const q = logQuery(f, { limit: String(f.limit ?? 200) });
  if (f.before) q.set("before", f.before);
  const res = await adminRequest(`/api/v1/admin/activity?${q}`);
  return res?.data ?? { items: [], more: false };
}

/** One line per person over the chosen days (the last 7 when none). */
export async function getSystemLogPeople(f: SystemLogFilter = {}): Promise<{ from: string | null; to: string | null; people: SystemLogPerson[] }> {
  const res = await adminRequest(`/api/v1/admin/activity/people?${logQuery({ ...f, userId: undefined, action: undefined })}`);
  return res?.data ?? { from: null, to: null, people: [] };
}

// ── Higoverse's own tax clients (platform admin only) ──────────────────────

export interface TaxClient {
  id: string;
  name: string;
  /** The person we deal with at the client. */
  delegate: string | null;
  /** International form, +250… */
  phone: string | null;
  /** RRA TIN, 9 digits. */
  tin: string | null;
  notes: string | null;
  /** Taxes they are registered for: TAX_TYPES codes, or another tax by name. */
  tax_types?: string[];
  /** Agreed monthly fee (Rwf); the client's contract is made with it. */
  monthly_fee?: number | null;
  /** How many contracts the client has (every client must have one). */
  contracts?: number;
  /** A stamp with signature is kept for the client's side of the contract. */
  has_stamp?: boolean;
  created_at: string | null;
  updated_at: string | null;
}

export type TaxClientInput = Pick<TaxClient, "name" | "delegate" | "phone" | "tin" | "notes" | "monthly_fee" | "tax_types">;

/** When each registered tax started and closed (days, or null). */
export type TaxDates = Record<string, { start: string | null; end: string | null }>;

/** The taxes on our list, named by "tax.<code>". Keep in sync with TAX_TYPES
 *  in auth-service app/core/taxes.py. */
export const TAX_TYPES = ["vat", "paye", "rssb", "cit", "pit", "qit", "wht", "excise", "rental", "property", "trading"] as const;

export const isListedTax = (code: string) => (TAX_TYPES as readonly string[]).includes(code);

/** A tax's name in the user's language; one typed by hand, as typed. */
export function taxName(code: string, t: (k: string) => string): string {
  return isListedTax(code) ? t(`tax.${code}`) : code;
}

export async function getTaxClients(): Promise<TaxClient[]> {
  const res = await adminRequest("/api/v1/admin/tax-clients");
  return res?.data ?? [];
}

export async function createTaxClient(payload: TaxClientInput): Promise<TaxClient> {
  const res = await adminRequest("/api/v1/admin/tax-clients", { method: "POST", body: JSON.stringify(payload) });
  return res.data;
}

export async function updateTaxClient(id: string, payload: Partial<TaxClientInput>): Promise<TaxClient> {
  const res = await adminRequest(`/api/v1/admin/tax-clients/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
  return res.data;
}

/** The tax work done for a client in a month. */
export interface TaxDone {
  client_id: string; month: string;
  /** The finished taxes, as in TaxClient.tax_types. */
  taxes: string[];
  /** Who finished each of them, and when (missing for older ones). */
  marks?: Record<string, { by: string; at: string }>;
  /** The whole client is finished. */
  complete: boolean;
  by: string | null; at: string | null;
}

export async function getTaxDone(month: string): Promise<TaxDone[]> {
  return (await adminRequest(`/api/v1/admin/tax-done?month=${month}`)).data ?? [];
}

/** Marks one tax, or without [tax] the whole client, done or not for a month. */
export async function setTaxDone(id: string, month: string, done: boolean, tax?: string): Promise<TaxDone> {
  return (await adminRequest(`/api/v1/admin/tax-clients/${id}/done`, { method: "PUT", body: JSON.stringify({ month, done, tax }) })).data;
}

export async function deleteTaxClient(id: string): Promise<void> {
  await adminRequest(`/api/v1/admin/tax-clients/${id}`, { method: "DELETE" });
}

/** Adds many at once; rows whose TIN is already on the list come back in `skipped`. */
export async function importTaxClients(rows: TaxClientInput[]): Promise<{ added: number; skipped: string[] }> {
  const res = await adminRequest("/api/v1/admin/tax-clients/import", { method: "POST", body: JSON.stringify({ rows }) });
  return res.data;
}

// ── Tax advisory contracts with those clients (platform admin only) ───────

/** Higoverse's side as printed on a contract (kept in the database). */
export interface TaxContractCompany {
  name?: string; tin?: string; representative?: string; title?: string;
  phone?: string; phone2?: string; email?: string; website?: string; address?: string;
  momo_code?: string; bank_name?: string; bank_account?: string;
}

export interface TaxContract {
  id: string;
  client_id: string | null;
  contract_date: string;   // YYYY-MM-DD
  start_date: string;
  client_name: string;
  client_tin: string | null;
  client_phone: string | null;
  client_representative: string | null;
  monthly_fee: number;
  payment_day: number;
  notes: string | null;
  company: TaxContractCompany;
  created_by: string | null;
  created_at: string | null;
  /** For the printed contract's QR. */
  doc_code?: string;
}

export type TaxContractInput = Omit<TaxContract, "id" | "created_by" | "created_at" | "doc_code">;

export async function getTaxContracts(clientId?: string): Promise<TaxContract[]> {
  const res = await adminRequest(`/api/v1/admin/tax-contracts${clientId ? `?client_id=${encodeURIComponent(clientId)}` : ""}`);
  return res?.data ?? [];
}

/** Higoverse's side as on the last contract (empty before the first). */
export async function getTaxContractCompany(): Promise<TaxContractCompany> {
  const res = await adminRequest("/api/v1/admin/tax-contracts/company");
  return res?.data ?? {};
}

export async function createTaxContract(payload: TaxContractInput): Promise<TaxContract> {
  const res = await adminRequest("/api/v1/admin/tax-contracts", { method: "POST", body: JSON.stringify(payload) });
  return res.data;
}

export async function updateTaxContract(id: string, payload: TaxContractInput): Promise<TaxContract> {
  const res = await adminRequest(`/api/v1/admin/tax-contracts/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
  return res.data;
}

export async function deleteTaxContract(id: string): Promise<void> {
  await adminRequest(`/api/v1/admin/tax-contracts/${id}`, { method: "DELETE" });
}

/** A contract for every client that has none (with their agreed fee); clients with no fee are named. */
export async function fillMissingTaxContracts(): Promise<{ made: number; no_fee: string[] }> {
  const res = await adminRequest("/api/v1/admin/tax-contracts/fill-missing", { method: "POST" });
  return res.data;
}

// ── Income from tax clients: expected (agreed fees) and real (payments) ───

export interface TaxPayment {
  id: string; client_id: string; period: string; amount: number; paid_on: string;
  method: "cash" | "mtn" | "bank" | null; reference: string | null; notes: string | null;
  created_by: string | null; created_at: string | null;
}

export interface TaxIncome {
  period: string;
  expected: number;
  received: number;
  outstanding: number;
  clients_expected: number;
  clients_paid: number;
  clients: { client_id: string; expected: number; received: number; status: "paid" | "partial" | "unpaid" | "none" }[];
  history: { period: string; expected: number; received: number }[];
}

export async function getTaxIncome(period: string, months = 6): Promise<TaxIncome> {
  const res = await adminRequest(`/api/v1/admin/tax-income?period=${period}&months=${months}`);
  return res.data;
}

export async function getTaxPayments(clientId: string): Promise<TaxPayment[]> {
  const res = await adminRequest(`/api/v1/admin/tax-payments?client_id=${encodeURIComponent(clientId)}`);
  return res?.data ?? [];
}

export type RecentTaxPayment = TaxPayment & { client_name: string | null };

// ── Higoverse's daily income other than tax clients' fees ─────────────────

export interface HvIncome {
  id: string; received_on: string; period: string; description: string; payer: string | null; amount: number;
  method: "cash" | "mtn" | "bank" | null; reference: string | null; notes: string | null;
  created_by: string | null; created_by_name: string | null; created_at: string | null;
  /** Recorded by the person signed in. */
  mine: boolean;
}
export type HvIncomeInput = Pick<HvIncome, "received_on" | "description" | "payer" | "amount" | "method" | "reference" | "notes">;

/** A month's daily income, the whole team's. */
export async function getHvIncomes(month: string): Promise<HvIncome[]> {
  const res = await adminRequest(`/api/v1/admin/hv-incomes?month=${month}`);
  return res?.data ?? [];
}

export async function recordHvIncome(p: HvIncomeInput): Promise<HvIncome> {
  return (await adminRequest("/api/v1/admin/hv-incomes", { method: "POST", body: JSON.stringify(p) })).data;
}

/** Correct one (a staff member: only what they recorded). */
export async function editHvIncome(id: string, p: HvIncomeInput): Promise<HvIncome> {
  return (await adminRequest(`/api/v1/admin/hv-incomes/${id}`, { method: "PATCH", body: JSON.stringify(p) })).data;
}

export interface HvGrowth {
  days: { day: string; income: number; expenses: number }[];
  /** This month so far, and the same days of last month. */
  month: { income: number; expenses: number }; previous: { income: number; expenses: number };
}

/** Higoverse day by day, without salaries and tax clients' payments. */
export async function getHvGrowth(days: number): Promise<HvGrowth> {
  return (await adminRequest(`/api/v1/admin/hv-growth?days=${days}`)).data;
}

/** Delete one (a staff member: only what they recorded). */
export async function deleteHvIncome(id: string): Promise<void> {
  await adminRequest(`/api/v1/admin/hv-incomes/${id}`, { method: "DELETE" });
}

/** The latest payments with client names (a staff member: only the ones they recorded). */
export async function getRecentTaxPayments(limit = 100): Promise<RecentTaxPayment[]> {
  const res = await adminRequest(`/api/v1/admin/tax-payments/recent?limit=${limit}`);
  return res?.data ?? [];
}

/** What a client owes for a month: the expected fee, what's paid, what's left. */
export async function getTaxPaymentBalance(clientId: string, period: string): Promise<{ period: string; expected: number; paid: number; left: number }> {
  const res = await adminRequest(`/api/v1/admin/tax-payments/balance?client_id=${encodeURIComponent(clientId)}&period=${period}`);
  return res.data;
}

export async function recordTaxPayment(p: Omit<TaxPayment, "id" | "created_by" | "created_at">): Promise<TaxPayment> {
  const res = await adminRequest("/api/v1/admin/tax-payments", { method: "POST", body: JSON.stringify(p) });
  return res.data;
}

/** Corrects a payment (the month still can't go over its fee). */
export async function updateTaxPayment(id: string, p: Pick<TaxPayment, "period" | "amount" | "paid_on" | "method" | "reference" | "notes">): Promise<TaxPayment> {
  const res = await adminRequest(`/api/v1/admin/tax-payments/${id}`, { method: "PATCH", body: JSON.stringify(p) });
  return res.data;
}

export async function deleteTaxPayment(id: string): Promise<void> {
  await adminRequest(`/api/v1/admin/tax-payments/${id}`, { method: "DELETE" });
}

// ── Stamps with signatures on tax contracts (data URLs) ───────────────────

export async function getCompanyStamp(): Promise<string | null> {
  const res = await adminRequest("/api/v1/admin/tax-stamps/company");
  return res?.data ?? null;
}
export async function setCompanyStamp(data: string | null): Promise<void> {
  await adminRequest("/api/v1/admin/tax-stamps/company", data ? { method: "PUT", body: JSON.stringify({ data }) } : { method: "DELETE" });
}
export async function getClientStamp(clientId: string): Promise<string | null> {
  const res = await adminRequest(`/api/v1/admin/tax-clients/${clientId}/stamp`);
  return res?.data ?? null;
}
export async function setClientStamp(clientId: string, data: string | null): Promise<void> {
  await adminRequest(`/api/v1/admin/tax-clients/${clientId}/stamp`, data ? { method: "PUT", body: JSON.stringify({ data }) } : { method: "DELETE" });
}

// ── Higoverse's own expenses: its employees' salaries and other costs ──────

export interface HvEmployee {
  id: string; name: string; position: string | null; phone: string | null;
  monthly_salary: number; start_date: string; end_date: string | null; notes: string | null;
}

export const HV_CATEGORIES = ["salary", "rent", "internet", "utilities", "transport", "equipment", "marketing", "tax", "fees", "other"] as const;
export type HvCategory = (typeof HV_CATEGORIES)[number];

/** A Word document attached to an expense. */
export interface HvExpenseFile { id: string; name: string; size: number }
/** The server's limits (hv_expenses.py): bytes for one document, documents for one expense. */
export const HV_FILE_MAX = 10 * 1024 * 1024;
export const HV_FILES_MAX = 5;

export interface HvExpense {
  id: string; period: string; category: HvCategory; employee_id: string | null; employee_name: string | null;
  description: string | null; amount: number; spent_on: string; method: "cash" | "mtn" | "bank" | null;
  reference: string | null; notes: string | null; created_by: string | null; created_at: string | null;
  /** Empty for a colleague's expense: `file_count` tells how many there are. */
  files: HvExpenseFile[];
  /** Only in the list: recorded by the person signed in, by whom, and its documents. */
  mine?: boolean; created_by_name?: string | null; file_count?: number;
}

export type HvExpenseIn = Pick<HvExpense, "period" | "category" | "employee_id" | "description" | "amount" | "spent_on" | "method" | "reference" | "notes">;

export interface HvSummary {
  period: string;
  total: number; salaries: number; other: number;
  income: number; net: number;
  salaries_owed: number; salaries_left: number;
  by_category: [HvCategory, number][];
  staff: { employee_id: string; name: string; owed: number; paid: number; status: "paid" | "partial" | "unpaid" }[];
  history: { period: string; salaries: number; other: number; total: number; income: number }[];
}

export async function getHvEmployees(): Promise<HvEmployee[]> {
  const res = await adminRequest("/api/v1/admin/hv-employees");
  return res?.data ?? [];
}
export async function saveHvEmployee(id: string | null, e: Omit<HvEmployee, "id">): Promise<HvEmployee> {
  const res = await adminRequest(id ? `/api/v1/admin/hv-employees/${id}` : "/api/v1/admin/hv-employees",
    { method: id ? "PATCH" : "POST", body: JSON.stringify(e) });
  return res.data;
}
export async function deleteHvEmployee(id: string): Promise<void> {
  await adminRequest(`/api/v1/admin/hv-employees/${id}`, { method: "DELETE" });
}

export async function getHvSummary(period: string, months = 6): Promise<HvSummary> {
  const res = await adminRequest(`/api/v1/admin/hv-expenses/summary?period=${period}&months=${months}`);
  return res.data;
}
/** A month's expenses (a staff member: only what they recorded, never salaries). */
export async function getHvExpenses(period: string): Promise<HvExpense[]> {
  const res = await adminRequest(`/api/v1/admin/hv-expenses?period=${period}`);
  return res?.data ?? [];
}
/** Records an expense, or corrects one ([id]); a salary can't go over the month's salary. */
export async function saveHvExpense(id: string | null, x: HvExpenseIn): Promise<HvExpense> {
  const res = await adminRequest(id ? `/api/v1/admin/hv-expenses/${id}` : "/api/v1/admin/hv-expenses",
    { method: id ? "PATCH" : "POST", body: JSON.stringify(x) });
  return res.data;
}
export async function deleteHvExpense(id: string): Promise<void> {
  await adminRequest(`/api/v1/admin/hv-expenses/${id}`, { method: "DELETE" });
}
export async function attachHvExpenseFile(expenseId: string, file: File): Promise<HvExpenseFile> {
  const res = await adminRequest(`/api/v1/admin/hv-expenses/${expenseId}/files?name=${encodeURIComponent(file.name)}`, {
    method: "POST", body: file,
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  });
  return res.data;
}
export async function removeHvExpenseFile(id: string): Promise<void> {
  await adminRequest(`/api/v1/admin/hv-expense-files/${id}`, { method: "DELETE" });
}
export async function downloadHvExpenseFile(f: HvExpenseFile): Promise<void> {
  const res = await authFetch(`${AUTH_API}/api/v1/admin/hv-expense-files/${f.id}`);
  if (!res.ok) throw new Error(`Couldn't download ${f.name}.`);
  const url = URL.createObjectURL(await res.blob());
  Object.assign(document.createElement("a"), { href: url, download: f.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
/** Pays what is left of every salary owed for [period]. */
export async function payHvSalaries(period: string, spent_on: string, method: HvExpense["method"]): Promise<{ paid: number; total: number }> {
  const res = await adminRequest("/api/v1/admin/hv-expenses/pay-salaries", { method: "POST", body: JSON.stringify({ period, spent_on, method }) });
  return res.data;
}

// ── Higoverse's own people: team, notifications and notices ──
export interface HvColleague { id: string; name: string; role: string; is_active: boolean; job_title: string | null; photo: string | null }
export interface HvNotif { id: string; kind: string; by: string | null; text: string | null; count: number; at: string; read: boolean }

export async function getHvTeam(): Promise<HvColleague[]> {
  return (await adminRequest("/api/v1/admin/hv-team")).data;
}
export async function getHvNotifications(): Promise<{ unread: number; items: HvNotif[] }> {
  return (await adminRequest("/api/v1/admin/hv-notifications")).data;
}
export async function readHvNotifications(ids?: string[]): Promise<void> {
  await adminRequest("/api/v1/admin/hv-notifications/read", { method: "POST", body: JSON.stringify(ids ? { ids } : {}) });
}
/** A notice to everyone, or to the people given. Returns how many got it. */
export async function sendHvNotice(text: string, to?: string[]): Promise<number> {
  return (await adminRequest("/api/v1/admin/hv-notifications", { method: "POST", body: JSON.stringify(to ? { text, to } : { text }) })).data.sent;
}
