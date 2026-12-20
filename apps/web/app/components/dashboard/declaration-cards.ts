// The icon and colour of each stage of a tax declaration, on the cards of
// the accountant's Home and Tax declarations.

import { CalendarClock, CircleCheck, FileCheck2, FileText, HandCoins, List, type LucideIcon } from "lucide-react";
import type { Tone } from "@/app/components/dashboard/SmartCard";
import type { CardKey } from "@/lib/declarations";

export const CARD_ICON: Record<CardKey, LucideIcon> = {
  current: FileText, late: CalendarClock, declared: FileCheck2, paid: CircleCheck, unpaid: HandCoins, types: List,
};
export const CARD_TONE: Record<CardKey, Tone> = { current: "blue", late: "orange", declared: "blue", paid: "blue", unpaid: "orange", types: "blue" };
