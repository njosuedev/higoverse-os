"use client";

import { Bone, ChartSkeleton, SkeletonRegion, SkeletonRows } from "@/app/components/ui/Skeleton";

interface Props {
  /** number of stat pill cards under the banner */
  cards?: number;
  /** show a table-row skeleton block */
  showTable?: boolean;
  /** number of table rows */
  rows?: number;
  /** show a chart block */
  showChart?: boolean;
  /** show extra form-field blocks (settings page) */
  showForm?: boolean;
}

const CARD = "rounded-data border border-border bg-white";

/** A whole page while it loads: the banner, then the blocks it will have. */
export default function PageSkeleton({ cards = 4, showTable = true, rows = 6, showChart = false, showForm = false }: Props) {
  return (
    <SkeletonRegion className="mx-auto min-h-screen max-w-7xl px-3 py-3 sm:px-5 sm:py-4">
      <div className="space-y-3">
        <div className={`${CARD} flex items-center gap-3 p-4`}>
          <Bone className="h-9 w-9 shrink-0 rounded-xl" />
          <div className="flex-1 space-y-2"><Bone className="h-3.5 w-40" /><Bone className="h-2.5 w-24" /></div>
          <Bone className="h-8 w-24 rounded-full" />
        </div>

        {cards > 0 && (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
            {Array.from({ length: cards }, (_, i) => (
              <div key={i} className={`${CARD} p-3`}>
                <Bone className="h-2.5 w-16" /><Bone className="mt-2.5 h-5 w-20" /><Bone className="mt-2.5 h-2 w-12" />
              </div>
            ))}
          </div>
        )}

        {showChart && (
          <div className={`${CARD} p-4`}>
            <Bone className="mb-5 h-3 w-32" />
            <ChartSkeleton className="h-40" />
          </div>
        )}

        {showForm && Array.from({ length: 3 }, (_, i) => (
          <div key={i} className={`${CARD} p-4`}>
            <Bone className="h-3.5 w-36" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {Array.from({ length: 4 }, (_, j) => (
                <div key={j}><Bone className="mb-2 h-2.5 w-20" /><Bone className="h-10 rounded-lg" /></div>
              ))}
            </div>
          </div>
        ))}

        {showTable && <div className={`${CARD} overflow-hidden`}><SkeletonRows rows={rows} announce={false} /></div>}
      </div>
    </SkeletonRegion>
  );
}
