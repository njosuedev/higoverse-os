"use client";

// The cards on a car company's accountant's pages (Home, Expenses, Tax
// declarations) and Higoverse's staff's Income and Expenses (`small`): a title, a figure and an icon in a white circle, over the
// two colours of the Higoverse logo.

import type React from "react";
import type { LucideIcon } from "lucide-react";
import { Bone } from "@/app/components/ui/Skeleton";
import Spinner from "@/app/components/ui/Spinner";

/** Deep on the left and fading to pale on the right: orange for what needs
 *  attention, blue for the rest. The text stays over the deep part; on phones
 *  it fills the card, so the fade stops at the logo's own colour. Set as
 *  styles: dark mode re-colours the blue classes. */
const TONE = {
  blue: { "--a": "#0055bd", "--b": "#1473e6", "--c": "#c3e1ff", color: "#0062d1" } as React.CSSProperties,
  orange: { "--a": "#bd4400", "--b": "#e65c00", "--c": "#ffdcbd", color: "#cc4c00" } as React.CSSProperties,
};
export type Tone = keyof typeof TONE;
export const FADE = "bg-[linear-gradient(100deg,var(--a),var(--b))] md:bg-[linear-gradient(100deg,var(--a),var(--b)_55%,var(--c))]";
export const toneStyle = (tone: Tone) => TONE[tone];

/** The pages' width and the cards' rows. */
export const SMART_PAGE = "mx-auto max-w-7xl px-3 py-3 sm:px-5 sm:py-4 compact:max-w-[1480px]";
export const SMART_GRID = "grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4";
/** The white box under the cards, and its centred title. */
export const SMART_PANEL = "hgv-grid rounded-lg bg-white px-3 pb-3 pt-3 md:px-6";
export const SMART_TITLE = "text-center text-[19px] font-bold text-text";

/** Four small cards in a row (two on phones). */
export const SMART_GRID_SMALL = "grid grid-cols-2 gap-2 lg:grid-cols-4";

const BOX = "hgv-smart-card flex min-w-0 items-center gap-3 rounded-lg text-left";
const SIZE = { normal: "min-h-[104px] px-4 py-3 md:px-5", small: "min-h-[72px] px-3 py-2" };

export default function SmartCard({ title, value, note, icon: Icon, tone = "blue", busy, pressed, expanded, small, onClick }: {
  title: string; value: string; note?: string; icon: LucideIcon; tone?: Tone;
  busy?: boolean; pressed?: boolean; expanded?: boolean; small?: boolean; onClick?: () => void;
}) {
  const box = `${BOX} ${SIZE[small ? "small" : "normal"]}`;
  const body = (<>
    <div className="min-w-0 flex-1 text-white">
      <h2 className={`font-semibold leading-tight ${small ? "truncate text-[12px]" : "text-[13px]"}`}>{title}</h2>
      <span aria-hidden="true" className={`block h-0.5 w-full max-w-[210px] bg-white/35 ${small ? "mt-1" : "mt-2"}`}><span className="block h-full w-2/5" style={{ background: "#fff" }} /></span>
      <p className={`truncate font-bold leading-none tabular-nums ${small ? "mt-1 py-0.5 text-[17px] md:text-[18px]" : value.length > 6 ? "py-0.5 text-[19px] md:text-[24px]" : "text-[26px] md:text-[30px]"} ${small ? "" : "mt-1.5"}`}>{value}</p>
      {note && <p className={`truncate text-[11px] ${small ? "mt-0.5" : "mt-1"}`} title={note}>{note}</p>}
    </div>
    <span aria-hidden="true" className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full max-sm:-ml-2 max-sm:h-7 max-sm:w-7 ${small ? "sm:h-7 sm:w-7" : ""} ${busy ? "" : "max-sm:hidden"}`} style={{ background: "#fff" }}>{busy ? <Spinner size={16} /> : <Icon size={small ? 15 : 18} />}</span>
  </>);
  if (!onClick) return <div className={`${box} ${FADE}`} style={TONE[tone]}>{body}</div>;
  return (
    <button type="button" onClick={onClick} aria-expanded={expanded} aria-pressed={pressed} aria-busy={busy} style={TONE[tone]}
      className={`${box} ${FADE} outline-offset-2 transition-[filter,box-shadow] hover:brightness-105 ${pressed ? "ring-2 ring-ink ring-offset-2 ring-offset-paper" : ""}`}>{body}</button>
  );
}

/** The cards while they load. */
export function SmartCardBones({ n, small, className = small ? SMART_GRID_SMALL : SMART_GRID }: { n: number; small?: boolean; className?: string }) {
  return (
    <div className={className}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={`flex items-center gap-3 rounded-lg border border-border bg-white ${SIZE[small ? "small" : "normal"]}`}>
          <div className="min-w-0 flex-1"><Bone className="h-3 w-28 max-w-full" /><Bone className="mt-3 h-0.5 w-full max-w-[210px]" /><Bone className="mt-2.5 h-6 w-9" /></div>
          <Bone className="h-9 w-9 shrink-0 !rounded-full max-sm:hidden" />
        </div>
      ))}
    </div>
  );
}
