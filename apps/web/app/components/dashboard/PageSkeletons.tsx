"use client";

// Every page of the dashboard while it loads, drawn with the same blocks, in
// the same places and sizes, as the page that replaces it, so nothing jumps
// when the data arrives. Home has its own file (HomeSkeleton).

import { Bone, SkeletonRegion, SkeletonRows } from "@/app/components/ui/Skeleton";
import { ListSkeleton } from "@/app/components/mobile/kit";
import { useExpensesOnly } from "@/lib/permissions";
import { SMART_PAGE, SmartCardBones } from "@/app/components/dashboard/SmartCard";
import HomeSkeleton from "./HomeSkeleton";

const CARD = "overflow-hidden rounded-xl border border-slate-200 bg-white";

function Page({ children, width = "max-w-7xl compact:max-w-[1480px]" }: { children: React.ReactNode; width?: string }) {
  return (
    <div className="min-h-screen">
      <SkeletonRegion className={`${width} mx-auto px-3 sm:px-5 py-3 sm:py-4 compact:py-2`}>{children}</SkeletonRegion>
    </div>
  );
}

/** From–to and the quick choices (DateRangeFilter). */
function Dates({ className = "" }: { className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      <Bone className="h-[29px] w-full !rounded-lg sm:w-64" />
      {[46, 52, 70, 64].map((w) => <Bone key={w} className="h-[29px] !rounded-lg" style={{ width: w }} />)}
    </div>
  );
}

/** The banner of a page: icon and title, figures, buttons, then search. */
function Banner({ chips = 0, tabs = false, search = true, filter = true, dates = false }: {
  chips?: number; tabs?: boolean; search?: boolean; filter?: boolean; dates?: boolean;
}) {
  return (
    <div className="hgv-surface mb-2 overflow-hidden rounded-2xl">
      <div className="flex items-center gap-3 px-4 pb-2 pt-3">
        <Bone className="h-8 w-8 shrink-0 !rounded-xl" />
        <div className="mr-auto space-y-1.5"><Bone className="h-2 w-14" /><Bone className="h-4 w-36" /></div>
        {chips > 0 && (
          <div className="hidden gap-2 md:flex">
            {Array.from({ length: chips }, (_, i) => <Bone key={i} className="h-[46px] w-[76px] !rounded-xl compact:h-6 compact:w-24" />)}
          </div>
        )}
        {tabs && <div className="hidden gap-1 sm:flex"><Bone className="h-6 w-24 !rounded-lg" /><Bone className="h-6 w-24 !rounded-lg" /></div>}
        <div className="flex gap-1.5"><Bone className="h-7 w-7 !rounded-lg" /><Bone className="h-7 w-24 !rounded-lg" /></div>
      </div>
      <div className="px-4 pb-3 pt-2"><Bone className="h-2.5 w-44" /></div>
      <div className="space-y-2 px-4 pb-3">
        {search && (
          <div className="flex gap-2">
            <Bone className="h-10 flex-1 !rounded-full compact:h-[26px]" />
            {filter && <Bone className="h-10 w-28 !rounded-full sm:w-44 compact:h-[26px] compact:w-32" />}
          </div>
        )}
        {dates && <Dates />}
      </div>
    </div>
  );
}

/** The row of figures under the banner. */
function Figures({ n, cols, note = false }: { n: number; cols: string; note?: boolean }) {
  return (
    <div className={`mb-2 grid gap-1.5 ${cols}`}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2">
          <Bone className="h-2.5" style={{ width: [72, 56, 84, 64][i % 4] }} />
          <Bone className="mt-1.5 h-[23px] compact:h-[15px]" style={{ width: [40, 88, 32, 64][i % 4] }} />
          {note && <Bone className="mt-2 h-3 w-16" />}
        </div>
      ))}
    </div>
  );
}

// How much of its column a value fills, so rows read as data, not as a grid.
const FILL = [78, 62, 88, 54, 70, 82, 48, 66];

/** A table: toolbar, column names, rows. `cols` are the columns' weights; the
 *  one at `main` has a second line. Phones show the rows as a list. */
function TableSkeleton({ cols, main = 0, rows = 8, tools = 4, thumb = false, className = "" }: {
  cols: number[]; main?: number; rows?: number; tools?: number; thumb?: boolean; className?: string;
}) {
  const grid = { gridTemplateColumns: cols.map((c) => `minmax(0,${c}fr)`).join(" ") };
  return (
    <div className={`${CARD} ${className}`}>
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-3 py-1.5">
        <Bone className="h-2.5 w-28" />
        <div className="flex gap-1.5">
          {Array.from({ length: tools }, (_, i) => <Bone key={i} className="h-[25px] w-14" />)}
        </div>
      </div>
      <div className="hidden gap-6 border-b border-slate-200 bg-slate-50 px-3 py-2.5 sm:grid compact:py-1.5" style={grid}>
        {cols.map((_, i) => <Bone key={i} className="h-2.5" style={{ width: `${Math.min(80, FILL[(i * 3) % 8])}%` }} />)}
      </div>
      {/* Slim rows: twice as many fit. */}
      {Array.from({ length: rows * 2 }, (_, r) => (
        <div key={r} className={`border-b border-slate-100 px-3 py-2 last:border-b-0 compact:py-0 ${r >= rows ? "hidden compact:block" : ""}`}>
          <div className="hidden min-h-7 items-center gap-6 sm:grid compact:h-[25px] compact:min-h-0" style={grid}>
            {cols.map((_, i) => i === main ? (
              <div key={i} className="flex items-center gap-2">
                {thumb && <Bone className="h-8 w-8 shrink-0 !rounded-lg compact:h-5 compact:w-5" />}
                <div className="min-w-0 flex-1 space-y-1.5 compact:space-y-0">
                  <Bone className="h-3 compact:h-2.5" style={{ width: `${FILL[(r * 3 + 1) % 8]}%` }} />
                  <Bone className="h-2 compact:hidden" style={{ width: `${FILL[(r + 3) % 8] / 2}%` }} />
                </div>
              </div>
            ) : <Bone key={i} className="h-2.5" style={{ width: `${FILL[(r * 5 + i * 3) % 8]}%` }} />)}
          </div>
          <div className="flex items-center gap-3 py-1 sm:hidden">
            <div className="min-w-0 flex-1 space-y-2">
              <Bone className="h-3" style={{ width: `${FILL[(r * 3 + 1) % 8]}%` }} />
              <Bone className="h-2.5 w-2/5" />
            </div>
            <Bone className="h-3 w-16" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Vehicles by car name (ModelGroups). */
export function ModelsSkeleton() {
  return (
    <SkeletonRegion className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      {[180, 130, 210, 150, 170, 120].map((w, i) => (
        <div key={i} className="flex items-center gap-2.5 border-b border-slate-100 px-3 py-3 compact:py-1.5">
          <Bone className="h-3.5 w-3.5" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Bone className="h-3.5" style={{ width: w }} />
            <div className="flex gap-2">
              <Bone className="h-2.5 w-20" />
              {i % 2 === 0 && <Bone className="h-2.5 w-28" />}
            </div>
          </div>
          <Bone className="h-6 w-16 !rounded-full" />
          <Bone className="h-6 w-6" />
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function ItemsSkeleton({ isCar }: { isCar: boolean }) {
  return (
    <Page>
      <Banner chips={isCar ? 4 : 3} />
      <Figures n={isCar ? 7 : 6} cols={`grid-cols-2 sm:grid-cols-3 ${isCar ? "lg:grid-cols-7" : "lg:grid-cols-6"}`} />
      {isCar ? <ModelsSkeleton /> : <TableSkeleton cols={[1, 6, 3, 3, 3, 2, 2, 3, 3, 3]} main={1} />}
    </Page>
  );
}

export function SalesSkeleton({ isCar }: { isCar: boolean }) {
  return (
    <Page>
      <div className="mb-2 flex w-full gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:w-fit">
        {Array.from({ length: isCar ? 3 : 2 }, (_, i) => <Bone key={i} className="h-8 flex-1 !rounded-lg sm:w-[92px] sm:flex-none" />)}
      </div>
      <Banner dates />
      <Figures n={isCar ? 4 : 5} cols="grid-cols-2 sm:grid-cols-3 lg:grid-cols-5" />
      <div className="mb-2 flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-1.5">
        <Bone className="h-2.5 w-16" /><Bone className="h-[22px] w-36 !rounded-lg" />
      </div>
      <TableSkeleton cols={[3, 5, 4, 3, 2, 3, 3, 3, 2]} main={1} className="mb-6" />
      <div className={CARD}>
        <div className="flex items-center gap-3 px-5 py-4">
          <Bone className="h-8 w-8 !rounded-xl" />
          <div className="mr-auto space-y-1.5"><Bone className="h-3.5 w-28" /><Bone className="h-2.5 w-40" /></div>
          <Bone className="h-7 w-24 !rounded-lg" />
        </div>
      </div>
    </Page>
  );
}

export function PartnersSkeleton({ isCar }: { isCar: boolean }) {
  return (
    <Page>
      <Banner filter={!isCar} />
      <Figures n={isCar ? 1 : 5} cols="grid-cols-2 sm:grid-cols-5" />
      <TableSkeleton cols={isCar ? [5, 3, 4, 4, 4, 2] : [5, 3, 3, 3, 4, 3, 2]} />
    </Page>
  );
}

export function PurchasesSkeleton() {
  return (
    <Page>
      <Banner tabs />
      <Figures n={6} cols="grid-cols-2 sm:grid-cols-3 lg:grid-cols-6" />
      <TableSkeleton cols={[5, 4, 3, 3, 2, 2, 3, 2]} />
    </Page>
  );
}

export function ExpensesSkeleton() {
  const viewOnly = useExpensesOnly();
  return (
    <Page>
      <div className="hgv-surface mb-2 space-y-2 overflow-hidden rounded-xl px-3 py-3">
        <div className="flex items-center gap-2">
          <Bone className="h-3.5 w-3.5 shrink-0" />
          <Bone className="mr-auto h-3.5 w-36" />
          <Bone className="hidden h-2.5 w-14 sm:block" />
          <Bone className="h-6 w-6 !rounded-lg" />
          <Bone className={`${viewOnly ? "h-7 w-24" : "h-8 w-28 compact:h-7"} !rounded-lg`} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Bone className="h-10 min-w-40 flex-1 !rounded-full compact:h-[26px]" />
          <Bone className="h-10 w-36 !rounded-full compact:h-[26px] compact:w-32" />
          <Bone className="hidden h-10 w-40 !rounded-full lg:block compact:h-[26px]" />
        </div>
        <Dates />
      </div>
      {viewOnly ? <SmartCardBones n={4} className="mb-3 grid grid-cols-2 gap-3 md:mb-4 md:gap-4 xl:grid-cols-4" /> : <Figures n={4} cols="grid-cols-2 sm:grid-cols-4" note />}
      <TableSkeleton cols={[3, 6, 3, 3, 2, 3, 3, 3]} main={1} rows={9} />
    </Page>
  );
}

/** The income list's rows. */
export function IncomeRows() {
  return (
    <SkeletonRegion>
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 border-b border-slate-100 px-4 py-2.5 last:border-b-0 compact:px-3 compact:py-1">
          <Bone className="h-3 w-16 shrink-0" />
          <div className="min-w-0 flex-1 space-y-2 compact:flex compact:items-center compact:gap-2 compact:space-y-0">
            <Bone className="h-3.5 max-w-full compact:h-2.5" style={{ width: [190, 240, 150, 210, 170, 260, 140][i] }} />
            <Bone className="h-2.5 max-w-[80%]" style={{ width: [140, 110, 170, 130, 150, 120, 100][i] }} />
          </div>
          <Bone className="h-3.5 w-20 shrink-0" />
          <div className="hidden gap-1 sm:flex"><Bone className="h-8 w-8 !rounded-lg compact:h-6 compact:w-6" /><Bone className="h-8 w-8 !rounded-lg compact:h-6 compact:w-6" /></div>
        </div>
      ))}
    </SkeletonRegion>
  );
}

/** Four figures with a label, a value and a note (Income). */
export function IncomeFigures() {
  return (
    <SkeletonRegion className="mb-2">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`rounded-xl border px-3.5 py-3 compact:px-2.5 compact:py-1.5 ${i ? "border-slate-200 bg-white" : "border-[#0a66c2]/25 bg-[#EBF2FD]"}`}>
            <Bone className="my-[3px] h-2.5 w-24 max-w-full" />
            <Bone className="mt-2.5 h-5 w-28 max-w-full compact:h-3.5" />
            <Bone className="mb-0.5 mt-2.5 h-3 w-20" />
          </div>
        ))}
      </div>
    </SkeletonRegion>
  );
}

/** Banner of Income and Ledger: title and hint, then a row of choices.
 *  Income has its button on a line of its own, Ledger the period under. */
function MoneyBanner({ ledger = false }: { ledger?: boolean }) {
  return (
    <div className={`${CARD} mb-2`}>
      <div className="flex items-center gap-2 px-4 pb-2 pt-3">
        <Bone className="h-4 w-4 shrink-0" />
        <div className="mr-auto min-w-0 space-y-1.5"><Bone className="h-3.5 w-32" /><Bone className="h-2.5 w-64 max-w-full" /></div>
        <Bone className="h-8 w-8 !rounded-lg" />
        <Bone className="hidden h-7 w-16 !rounded-lg sm:block" /><Bone className="hidden h-7 w-14 !rounded-lg sm:block" />
      </div>
      {!ledger && <Bone className="mx-4 mb-3 h-8 w-32 !rounded-lg" />}
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-4 py-2">
        <Bone className="h-[30px] w-56 !rounded-lg" />
        <Bone className="h-[30px] w-40 !rounded-lg" />
        <Dates className="lg:ml-auto" />
      </div>
      {ledger && <div className="border-t border-slate-100 px-4 py-2.5"><Bone className="h-2.5 w-60" /></div>}
    </div>
  );
}

function IncomeSkeleton() {
  return <Page><MoneyBanner /><IncomeFigures /><div className={CARD}><IncomeRows /></div></Page>;
}

const LEDGER = { gridTemplateColumns: [5, 6, 4, 7, 10, 8, 5, 5, 5].map((c) => `minmax(0,${c}fr)`).join(" ") };

/** The general ledger's accounts and their lines. */
export function LedgerRows() {
  return (
    <SkeletonRegion className={CARD}>
      <div className="grid gap-4 border-b border-slate-200 bg-slate-50 px-2.5 py-2.5" style={LEDGER}>
        {Array.from({ length: 9 }, (_, i) => <Bone key={i} className={`h-2.5 w-3/5 ${i > 5 ? "justify-self-end" : ""}`} />)}
      </div>
      {[168, 224, 140].map((w, g) => (
        <div key={g} className="border-b border-slate-200 last:border-b-0">
          <div className="bg-[#EBF2FD] px-2.5 py-2"><Bone className="h-3" style={{ width: w }} /></div>
          {[0, 1, 2, 3].map((r) => (
            <div key={r} className="grid gap-4 border-t border-slate-100 px-2.5 py-2.5" style={LEDGER}>
              {Array.from({ length: 9 }, (_, i) => (
                // A line is either a debit or a credit.
                <Bone key={i} className={`h-2.5 ${i > 5 ? "justify-self-end" : ""} ${i === 6 + ((r + g) % 2) ? "invisible" : ""}`}
                  style={{ width: `${FILL[(r * 5 + i * 3 + g) % 8]}%` }} />
              ))}
            </div>
          ))}
        </div>
      ))}
    </SkeletonRegion>
  );
}

export function LedgerSkeleton() {
  return <Page><MoneyBanner ledger /><LedgerRows /></Page>;
}

function DeclarationsSkeleton() {
  const viewOnly = useExpensesOnly();
  if (viewOnly) return <div className={SMART_PAGE}><SkeletonRegion><SmartCardBones n={6} /></SkeletonRegion></div>;
  return (
    <Page>
      <div className="mb-2 flex items-center gap-2"><Bone className="mr-auto h-4 w-36" /><Bone className="h-7 w-16 !rounded-lg" /></div>
      <div className="mb-2 flex flex-wrap gap-1.5">{[52, 88, 76, 80, 84, 72].map((w, i) => <Bone key={i} className="h-[26px] !rounded-full" style={{ width: w }} />)}</div>
      <TableSkeleton cols={[3, 2, 2, 2, 2, 2, 2, 2]} rows={10} tools={0} />
    </Page>
  );
}

export function ReportsSkeleton({ isCar }: { isCar: boolean }) {
  return (
    <Page>
      <div className="space-y-3">
        <Banner search={false} dates />
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="rounded-xl border border-slate-200 bg-white p-3">
              <Bone className="h-2.5 w-20" /><Bone className="mt-2 h-5 w-28 max-w-full compact:h-3.5" /><Bone className="mt-2 h-2.5 w-24 max-w-full" />
            </div>
          ))}
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <Bone className="h-3.5 w-44" /><Bone className="mb-3 mt-2 h-2.5 w-64 max-w-full" />
          <div className={`grid grid-cols-2 gap-2 ${isCar ? "md:grid-cols-5" : "md:grid-cols-3"}`}>
            {Array.from({ length: isCar ? 5 : 3 }, (_, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-2.5">
                <Bone className="h-2.5 w-16" /><Bone className="mt-2 h-4 w-24 max-w-full" /><Bone className="mt-2 h-2.5 w-20" />
                <Bone className="mt-2 h-7" />
              </div>
            ))}
          </div>
          <div className="mt-4 flex h-[200px] items-end gap-3 sm:gap-6">
            {[45, 70, 55, 85, 60, 95, 50, 75].map((h, i) => <Bone key={i} className="flex-1 !rounded-b-none" style={{ height: `${h}%` }} />)}
          </div>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="rounded-xl border border-slate-200 bg-white p-4">
              <Bone className="h-3.5 w-32" /><Bone className="mt-2 h-2.5 w-24" />
              <div className="mt-4 flex">
                {[0, 1, 2, 3, 4].map((k) => <span key={k} className={`rounded-full bg-white p-0.5 ${k ? "-ml-3" : ""}`}><Bone className="h-11 w-11 !rounded-full" /></span>)}
              </div>
              <Bone className="mt-3 h-3 w-40" /><Bone className="mt-2 h-2.5 w-28" />
            </div>
          ))}
        </div>
      </div>
    </Page>
  );
}

/** Attendance for a month: each person's totals over a square per day. */
export function MonthRows() {
  return (
    <SkeletonRegion className="overflow-hidden rounded-data border border-border bg-white">
      {[150, 120, 170, 135].map((w, i) => (
        <div key={i} className="border-b border-border px-4 py-3 last:border-b-0 compact:px-3 compact:py-1.5">
          <div className="flex items-center gap-4">
            <Bone className="mr-auto h-3.5" style={{ width: w }} />
            {[0, 1, 2, 3, 4].map((k) => <Bone key={k} className="hidden h-2.5 w-14 sm:block" />)}
          </div>
          <div className="mt-2.5 flex flex-wrap gap-[3px]">
            {Array.from({ length: 30 }, (_, d) => <Bone key={d} className="h-5 w-5 !rounded-[4px]" />)}
          </div>
        </div>
      ))}
    </SkeletonRegion>
  );
}

/** Attendance for a day: each person and the marks to choose from. */
export function DayRows() {
  return (
    <SkeletonRegion className="overflow-hidden rounded-data border border-border bg-white">
      {[150, 120, 170, 135, 160].map((w, i) => (
        <div key={i} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 last:border-b-0 compact:px-3 compact:py-1">
          <div className="min-w-[160px] flex-1 space-y-2 compact:flex compact:items-center compact:gap-2 compact:space-y-0"><Bone className="h-3.5 compact:h-2.5" style={{ width: w }} /><Bone className="h-2.5 w-24 compact:h-2" /></div>
          <div className="flex gap-1.5">{[0, 1, 2, 3, 4].map((k) => <Bone key={k} className="h-8 w-12 !rounded-press sm:w-16 compact:h-[22px]" />)}</div>
        </div>
      ))}
    </SkeletonRegion>
  );
}

/** Attendance and Payroll: a title with its tabs, a bar, then the people. */
function StaffSkeleton({ payroll = false }: { payroll?: boolean }) {
  return (
    <div className="min-h-screen">
      <SkeletonRegion className={`mx-auto ${payroll ? "max-w-6xl" : "max-w-5xl"} px-3 py-3 sm:px-5 compact:max-w-[1480px] compact:py-2`}>
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <div className="mr-auto space-y-2 py-1"><Bone className="h-5 w-32 compact:h-3.5" /><Bone className="h-3 w-56 compact:h-2.5" /></div>
            <Bone className="h-9 w-32 !rounded-press" />
          </div>
          <div className="overflow-hidden rounded-data border border-border bg-white">
            <div className="p-3"><Bone className="h-7 w-52" /></div>
            {payroll && (
              <div className="grid grid-cols-2 gap-px border-t border-border bg-border lg:grid-cols-4">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="bg-white px-3.5 py-3"><Bone className="h-2.5 w-24" /><Bone className="mt-2.5 h-5 w-28 compact:h-3.5" /><Bone className="mt-2.5 h-2.5 w-10" /></div>
                ))}
              </div>
            )}
          </div>
          {payroll
            ? <div className="overflow-hidden rounded-data border border-border bg-white"><SkeletonRows rows={5} announce={false} /></div>
            : <MonthRows />}
        </div>
      </SkeletonRegion>
    </div>
  );
}

function TeamSkeleton() {
  return (
    <SkeletonRegion className="mx-auto max-w-3xl px-4 py-6 compact:max-w-5xl compact:py-2">
      <Bone className="h-6 w-28 compact:h-3.5" /><Bone className="mt-3 h-3 w-96 max-w-full" /><Bone className="mt-2 h-3 w-64" />
      <div className="mt-6 compact:mt-3 overflow-hidden rounded-data border border-border bg-white"><SkeletonRows rows={5} avatar announce={false} /></div>
    </SkeletonRegion>
  );
}

/** Messages: the people, and the place for the conversation. */
export function MessagesSkeleton() {
  return (
    <SkeletonRegion className="mx-auto h-[calc(var(--hgv-dvh,100dvh)-52px-env(safe-area-inset-top)-var(--hgv-tabbar,0px))] max-w-7xl overflow-hidden border-x border-border bg-white [&>div]:flex [&>div]:h-full">
      <div className="w-full border-r border-border md:w-[360px] md:flex-none">
        <div className="px-4 pb-2 pt-4"><Bone className="my-1 h-5 w-28 compact:my-0 compact:h-3.5" /><Bone className="mt-3 h-2.5 w-56" /></div>
        <div className="px-3 pb-2"><Bone className="h-9 !rounded-lg" /></div>
        {[128, 96, 144, 112, 136, 104].map((w, i) => (
          <div key={i} className="flex items-center gap-3 px-4 py-3">
            <Bone className="h-11 w-11 shrink-0 !rounded-full" />
            <div className="flex-1 space-y-2"><Bone className="h-3" style={{ width: w }} /><Bone className="h-2.5 w-44 max-w-full" /></div>
            <Bone className="h-2.5 w-8" />
          </div>
        ))}
      </div>
      <div className="hidden flex-1 flex-col items-center justify-center gap-3 md:flex">
        <Bone className="h-11 w-11 !rounded-full" /><Bone className="h-3.5 w-24" /><Bone className="h-2.5 w-56" />
      </div>
    </SkeletonRegion>
  );
}

/** Settings: the banner, then its sections of fields. */
export function SettingsSkeleton() {
  // Someone who only views expenses has one section here: their password.
  const viewOnly = useExpensesOnly();
  return (
    <Page width="max-w-3xl">
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-5 compact:p-3">
          <Bone className="h-10 w-10 !rounded-xl" />
          <div className="mr-auto space-y-2"><Bone className="h-4 w-24" /><Bone className="h-2.5 w-48" /></div>
          <Bone className="h-8 w-8 !rounded-lg" />
        </div>
        {viewOnly ? (
          <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-5 py-4">
            <Bone className="h-7 w-7 !rounded-lg" />
            <div className="space-y-2"><Bone className="h-3 w-40 compact:h-2.5" /><Bone className="h-2.5 w-44 compact:h-2" /></div>
          </div>
        ) : [5, 3, 4].map((fields, s) => (
          <div key={s} className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center gap-2.5 border-b border-slate-100 px-5 py-4">
              <Bone className="h-7 w-7 !rounded-lg" /><Bone className="h-3.5 w-32" />
            </div>
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              {Array.from({ length: fields }, (_, i) => (
                <div key={i} className={fields % 2 && i === 0 ? "sm:col-span-2" : ""}><Bone className="mb-2 h-2.5 w-20" /><Bone className="h-10 !rounded-lg compact:h-7" /></div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Page>
  );
}

/** The skeleton of the page at this address, for when the page itself can't
 *  draw yet. */
export function RouteSkeleton({ pathname, isCar }: { pathname: string; isCar: boolean }) {
  const section = pathname.split("/")[1];
  const page = (() => {
    switch (section) {
      case "":           return <HomeSkeleton isCar={isCar} fin prof={!isCar} />;
      case "items":      return <ItemsSkeleton isCar={isCar} />;
      case "sales":      return <SalesSkeleton isCar={isCar} />;
      case "partners":   return <PartnersSkeleton isCar={isCar} />;
      case "purchases":  return <PurchasesSkeleton />;
      case "expenses":   return <ExpensesSkeleton />;
      case "income":     return <IncomeSkeleton />;
      case "declarations": return <DeclarationsSkeleton />;
      case "ledger":     return <LedgerSkeleton />;
      case "reports":    return <ReportsSkeleton isCar={isCar} />;
      case "attendance": return <StaffSkeleton />;
      case "payroll":    return <StaffSkeleton payroll />;
      case "team":       return <TeamSkeleton />;
      case "messages":   return <MessagesSkeleton />;
      case "settings":   return <SettingsSkeleton />;
      default:           return null;
    }
  })();
  // Phones draw these as the app does: a list.
  if (!["", "items", "sales", "business"].includes(section)) return page;
  return (
    <>
      <div className="hidden md:block">{page}</div>
      <SkeletonRegion className="py-3 md:hidden">
        <Bone className="mx-4 mb-3 h-10 !rounded-full" />
        <ListSkeleton thumb={section === "items"} />
      </SkeletonRegion>
    </>
  );
}
