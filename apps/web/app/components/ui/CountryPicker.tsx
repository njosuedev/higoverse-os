"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useLanguage } from "@/lib/language-context";
import { COUNTRIES, foldCountry, matchCountry } from "@/lib/countries";

/** A country typed or picked from the list: typing filters it, arrow keys
 *  move, Enter picks, Escape closes. Leaving the field fixes the spelling
 *  ("rwanda" → "Rwanda"); text that isn't a country stays, for the form to
 *  flag. */
export default function CountryPicker({ value, onChange, placeholder, invalid = false, name }: {
  value: string;
  onChange: (country: string) => void;
  placeholder?: string;
  invalid?: boolean;
  name?: string;
}) {
  const { t } = useLanguage();
  const listId = useId();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const matches = useMemo(() => {
    const q = foldCountry(value);
    if (!q || matchCountry(value)) return COUNTRIES;
    const starts = COUNTRIES.filter((c) => foldCountry(c).startsWith(q));
    return [...starts, ...COUNTRIES.filter((c) => !starts.includes(c) && foldCountry(c).includes(q))];
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, open, listId]);

  // The list opens on the chosen country, not at the top.
  function show() {
    const at = matches.indexOf(matchCountry(value) ?? "");
    setActive(at >= 0 ? at : 0);
    setOpen(true);
  }

  function pick(c: string) { onChange(c); setOpen(false); }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); if (!open) show(); else setActive((i) => Math.min(i + 1, matches.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter" && open) { e.preventDefault(); if (matches[active]) pick(matches[active]); }
    else if (e.key === "Escape" && open) { e.preventDefault(); setOpen(false); }
  }

  return (
    <div ref={box} className="relative">
      <input name={name} value={value} placeholder={placeholder} autoComplete="off"
        role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-invalid={invalid}
        aria-activedescendant={open && matches[active] ? `${listId}-${active}` : undefined}
        onFocus={show} onClick={() => { if (!open) show(); }} onKeyDown={onKey}
        onChange={(e) => { onChange(e.target.value); setActive(0); setOpen(true); }}
        onBlur={() => { const m = matchCountry(value); if (m && m !== value) onChange(m); }}
        className={`h-10 bg-white border text-gray-800 placeholder:text-gray-400 rounded-lg pl-3 pr-8 w-full text-sm focus:outline-none focus:ring-2 transition ${
          invalid ? "border-red-400 focus:ring-red-500/20" : "border-slate-200 hover:border-slate-300 focus:ring-[#0a66c2]/30 focus:border-[#0a66c2]"}`} />
      <ChevronDown size={16} aria-hidden="true" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
      {open && (
        <ul id={listId} role="listbox"
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-60 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {matches.length === 0 && <li className="px-3 py-3 text-center text-sm text-slate-500">{t("country.none_found")}</li>}
          {matches.map((c, i) => (
            <li key={c} id={`${listId}-${i}`} role="option" aria-selected={c === value}
              onPointerDown={(e) => e.preventDefault()} onClick={() => pick(c)} onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 text-sm text-gray-800 ${i === active ? "bg-blue-50" : ""} ${c === value ? "font-semibold" : ""}`}>
              {c}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
