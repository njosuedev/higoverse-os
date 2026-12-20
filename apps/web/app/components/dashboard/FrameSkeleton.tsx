"use client";

// The frame around every page while it loads: the top bar's links, the menu
// on the left and the point of sale on the right, each as wide and in the
// same place as the real one, so the page between them never moves.

import { ShoppingCart } from "lucide-react";
import { Bone, SkeletonRows } from "@/app/components/ui/Skeleton";
import { useLanguage } from "@/lib/language-context";
import { PAYROLL_ROLES } from "@/lib/payroll-api";
import { AccountantHomeSkeleton } from "./AccountantHome";
import { RouteSkeleton } from "./PageSkeletons";

/** The four pages across the top. */
export function TopNavSkeleton() {
  return (
    <>
      {[40, 58, 72, 36].map((w) => (
        <div key={w} aria-hidden="true" className="flex min-w-[72px] flex-col items-center justify-center gap-1.5 px-3 lg:min-w-0 lg:flex-row lg:gap-2 lg:px-4">
          <Bone className="h-5 w-5" />
          <Bone className="h-2 max-w-12 lg:h-2.5 lg:max-w-none" style={{ width: w }} />
        </div>
      ))}
    </>
  );
}

const WIDTHS = [84, 60, 72, 56, 96, 68];

/** One menu entry: beside its icon on computers, under it on tablets. */
function SideRow({ w }: { w: number }) {
  return (
    <div className="flex h-10 items-center gap-3 px-3 compact:h-8 compact:gap-2.5 max-lg:h-14 max-lg:flex-col max-lg:justify-center max-lg:gap-1.5 max-lg:px-1">
      <Bone className="h-5 w-5 shrink-0 compact:h-4 compact:w-4" />
      <Bone className="h-2.5 max-lg:h-2 max-lg:max-w-11" style={{ width: w }} />
    </div>
  );
}

/** The menu's sections, with as many entries in each as this person will have
 *  (the rules of DashboardHeader). `isCar` null: not known yet. */
export function SideMenuSkeleton({ role = "owner", isCar }: { role?: string; isCar: boolean | null }) {
  const boss = role === "owner" || role === "admin";
  const books = boss || role === "manager" || role === "accountant";
  const viewer = isCar === true && role === "accountant"; // Messages and Expenses only
  const reports = boss || isCar === false;
  const ledger = boss && isCar !== false;
  const groups = [
    1,
    (books ? (isCar ? 3 : 2) : 0) + (reports ? 1 : 0) + (ledger ? 1 : 0),
    PAYROLL_ROLES.includes(role) ? 2 : 0,
  ].filter(Boolean);
  // Home, Messages, Expenses, Declarations: one list, no section names.
  if (viewer) return <div aria-hidden="true" className="flex flex-col gap-0.5">{[40, 62, 58, 80].map((w) => <SideRow key={w} w={w} />)}</div>;
  return (
    <div aria-hidden="true">
      {groups.map((n, g) => (
        <div key={g} className={g ? "mt-4 max-lg:mt-2" : ""}>
          <div className="px-3 pb-1.5 max-lg:hidden"><Bone className="my-[3.5px] h-[9.5px]" style={{ width: [66, 56, 78][g] }} /></div>
          {g > 0 && <div className="mx-3 mb-2 border-t border-border lg:hidden" />}
          <div className="flex flex-col gap-0.5">
            {Array.from({ length: n }, (_, i) => <SideRow key={i} w={WIDTHS[(g * 2 + i) % 6]} />)}
          </div>
        </div>
      ))}
    </div>
  );
}

/** The business at the foot of the menu: its logo, name and the role. */
export function AccountSkeleton() {
  return (
    <div aria-hidden="true" className="mb-2 flex items-center gap-3 px-2 py-1.5 max-lg:justify-center max-lg:px-0">
      <Bone className="h-9 w-9 shrink-0 !rounded-press" />
      <div className="space-y-1.5 max-lg:hidden"><Bone className="h-3 w-28" /><Bone className="h-2 w-14" /></div>
    </div>
  );
}

/** The point of sale, where it is always open (wide screens). */
export function PosSkeleton() {
  const { t } = useLanguage();
  return (
    <aside aria-hidden="true"
      className="hgv-pos hgv-no-print fixed bottom-0 right-0 top-[calc(52px+env(safe-area-inset-top))] z-30 hidden w-[300px] flex-col border-l border-border bg-paper 2xl:flex">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <ShoppingCart size={14} className="text-text-faint" />
        <p className="text-sm font-semibold text-text-faint">{t("pos.title")}</p>
      </div>
      <div className="border-b border-border px-3 py-2"><Bone className="h-[34px] !rounded-lg" /></div>
      <div className="flex flex-col items-center px-6 py-11"><Bone className="h-2.5 w-44" /></div>
    </aside>
  );
}

/** The admin panel before sign-in has been read: its dark bar and menu, and a
 *  slim list, as most of its sections are (the section itself isn't known). */
export function AdminFrameSkeleton() {
  return (
    <div className="hgv-frame">
      <div className="h-[calc(52px+env(safe-area-inset-top))]" />
      <header className="fixed left-0 right-0 top-0 z-50 flex h-[calc(52px+env(safe-area-inset-top))] items-center gap-2.5 bg-[#1d2226] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[env(safe-area-inset-top)] text-white sm:pl-[max(1rem,env(safe-area-inset-left))]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/higoverse-logo.png" alt="" className="h-8 w-8 rounded-press object-cover" />
        <span className="font-display text-[17px] font-semibold tracking-tight">Higoverse</span>
        <span aria-hidden="true" className="ml-auto mr-1 h-8 w-8 rounded-full bg-white/15" />
      </header>
      <aside className="hgv-aside" aria-hidden="true">
        <div className="flex flex-1 flex-col gap-0.5 overflow-hidden px-2 py-3 lg:px-3">
          <div className="px-3 pb-1.5 max-lg:hidden"><Bone className="my-[3.5px] h-[9.5px] w-20" /></div>
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="flex h-8 items-center gap-2.5 px-3 max-lg:h-14 max-lg:flex-col max-lg:justify-center max-lg:gap-1.5 max-lg:px-0.5">
              <Bone className="h-4 w-4 shrink-0 max-lg:h-5 max-lg:w-5" />
              <Bone className="h-2.5 max-lg:h-2 max-lg:max-w-11" style={{ width: WIDTHS[i % 6] }} />
            </div>
          ))}
        </div>
      </aside>
      <div className="hgv-tabbar md:hidden" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <div key={i} className="hgv-tab"><Bone className="h-6 w-6" /></div>)}
      </div>
      <div className="mx-auto max-w-[1480px] space-y-2 px-3 py-2 sm:px-4">
        <div aria-hidden="true" className="hgv-surface flex h-[38px] items-center gap-2.5 rounded-xl px-3">
          <Bone className="h-6 w-6" /><Bone className="mr-auto h-2.5 w-28" /><Bone className="h-5 w-20 !rounded-full" />
        </div>
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <div aria-hidden="true" className="flex h-10 items-center gap-2 border-b border-gray-100 bg-slate-50/60 px-3">
            <Bone className="mr-auto h-6 w-40 !rounded-lg" /><Bone className="h-6 w-24 !rounded-lg" />
          </div>
          <SkeletonRows rows={16} slim />
        </div>
      </div>
    </div>
  );
}

/** The whole app before sign-in has been read in the browser: what the server
 *  sends, so a slow phone or connection shows the app's shape, not a blank.
 *  See .hgv-frame in globals.css. */
export default function FrameSkeleton({ pathname }: { pathname: string }) {
  return (
    <div className="hgv-frame">
      <div className="h-[calc(52px+env(safe-area-inset-top))]" />
      <header className="fixed left-0 right-0 top-0 z-50 flex h-[calc(52px+env(safe-area-inset-top))] items-center justify-between border-b border-border bg-paper pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[env(safe-area-inset-top)] sm:pl-[max(1rem,env(safe-area-inset-left))] sm:pr-[max(1rem,env(safe-area-inset-right))]">
        <div className="flex items-center gap-2.5 self-stretch lg:w-[calc(var(--hgv-aside)-max(1rem,env(safe-area-inset-left)))] lg:shrink-0 lg:border-r lg:border-border">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/higoverse-logo.png" alt="" className="h-8 w-8 rounded-press object-cover" />
          <span className="text-[23px] font-black leading-none tracking-[-0.8px] text-ink md:font-display md:text-[17px] md:font-semibold md:tracking-tight md:text-text">Higoverse</span>
        </div>
        <div className="mx-2 hidden min-w-0 flex-1 items-stretch justify-center gap-1 self-stretch md:flex"><div className="hgv-frame-staff contents"><TopNavSkeleton /></div></div>
        <div className="flex items-center gap-2" aria-hidden="true">
          <Bone className="h-9 w-9 !rounded-full lg:w-56 xl:w-64" />
          <Bone className="h-9 w-9 !rounded-full" />
          <Bone className="hidden h-8 w-8 !rounded-full md:block" />
        </div>
      </header>
      <aside className="hgv-aside" aria-hidden="true">
        <div className="flex-1 overflow-hidden px-2 py-3 lg:px-3">
          <div className="hgv-frame-staff"><SideMenuSkeleton isCar={null} /></div>
          <div className="hgv-frame-accountant"><SideMenuSkeleton role="accountant" isCar /></div>
        </div>
        <div className="border-t border-border px-2 py-3 lg:px-3"><AccountSkeleton /><SideRow w={44} /><SideRow w={60} /></div>
      </aside>
      <div className="hgv-tabbar md:hidden" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => <div key={i} className="hgv-tab"><Bone className="h-6 w-6" /></div>)}
      </div>
      {/* Both kinds of business, one of them shown. */}
      <div className="hgv-frame-car">
        {pathname === "/" ? (<>
          {/* No point of sale at a car company: its accountant. */}
          <div className="hgv-frame-accountant"><AccountantHomeSkeleton /></div>
          <div className="hgv-frame-staff"><RouteSkeleton pathname={pathname} isCar /></div>
        </>) : <RouteSkeleton pathname={pathname} isCar />}
      </div>
      <div className="hgv-frame-shop"><RouteSkeleton pathname={pathname} isCar={false} /></div>
      <PosSkeleton />
    </div>
  );
}
