"use client";

import React from "react";
import Link from "next/link";

type Tone = "blue" | "orange" | "green" | "red" | "amber" | "slate";
type Size = "sm" | "md" | "lg";

interface StatCardProps {
  label: string;
  value: string | number;
  icon?: React.ReactNode;
  subtitle?: string;
  tone?: Tone;
  size?: Size;
  href?: string;
  delta?: { value: string; direction: "up" | "down" };
  className?: string;
}

const TONE_MAP: Record<Tone, string> = {
  blue: "text-ink",
  orange: "text-accent-dark",
  green: "text-success",
  red: "text-accent-dark",
  amber: "text-warning",
  slate: "text-text-muted",
};

/** Shared KPI tile. Pass size="lg" for the hero metric (e.g. Revenue) in a stat row.
 *  No icon-in-colored-box chrome — the number does the work, set in the display face. */
export default function StatCard({
  label,
  value,
  icon,
  subtitle,
  tone = "blue",
  size = "md",
  href,
  delta,
  className = "",
}: StatCardProps) {
  const isLg = size === "lg";
  const isSm = size === "sm";

  const body = (
    <div
      className={`hgv-card-hover flex h-full flex-col justify-between border border-border bg-white rounded-data ${
        isLg ? "p-6" : isSm ? "px-2.5 py-1.5" : "p-5"
      } ${tone === "amber" || tone === "red" ? "hgv-warn" : ""} ${className}`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className={`font-medium uppercase tracking-wide text-text-muted ${isLg ? "text-xs" : "text-[11px]"} ${isSm ? "truncate" : ""}`}>{label}</p>
        {icon && (
          <span className={`shrink-0 ${TONE_MAP[tone]} ${isLg ? "[&>svg]:h-5 [&>svg]:w-5" : isSm ? "[&>svg]:h-3.5 [&>svg]:w-3.5" : "[&>svg]:h-4 [&>svg]:w-4"}`}>
            {icon}
          </span>
        )}
      </div>

      <div className={`${isSm ? "mt-0.5" : "mt-3"} flex items-end justify-between gap-2`}>
        <h3 className={`hgv-figure font-display font-semibold text-text ${isLg ? "text-4xl" : isSm ? "truncate text-base" : "text-[1.75rem]"}`}>{value}</h3>
        {delta && (
          <span
            className={`hgv-figure mb-0.5 flex shrink-0 items-center gap-0.5 text-xs font-semibold ${
              delta.direction === "up" ? "text-success" : "text-accent-dark"
            }`}
          >
            {delta.direction === "up" ? "▲" : "▼"} {delta.value}
          </span>
        )}
      </div>

      {subtitle && <p className={`${isSm ? "" : "mt-1"} text-text-faint ${isSm ? "truncate text-[11px]" : "text-xs"}`}>{subtitle}</p>}
    </div>
  );

  if (href) {
    return (
      <Link href={href} className="block h-full">
        {body}
      </Link>
    );
  }
  return body;
}
