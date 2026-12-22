"use client";

// Word documents (.docx) attached to one of Higoverse's expenses. Adding and
// removing are only noted in the form; commit() sends them once the expense
// itself is saved, so Cancel really changes nothing.

import { useRef, useState } from "react";
import { FileText, Paperclip, X } from "lucide-react";
import {
  attachHvExpenseFile, downloadHvExpenseFile, removeHvExpenseFile, HV_FILE_MAX, HV_FILES_MAX, type HvExpenseFile,
} from "@/lib/admin-api";
import Spinner from "@/app/components/ui/Spinner";

type T = (k: string) => string;
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function useExpenseFiles(t: T, initial: HvExpenseFile[] = []) {
  const [kept, setKept] = useState(initial);
  const [removed, setRemoved] = useState<HvExpenseFile[]>([]);
  const [picked, setPicked] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);

  return {
    kept, picked, error,
    reset(files: HvExpenseFile[] = []) { setKept(files); setRemoved([]); setPicked([]); setError(null); },
    add(files: File[]) {
      let problem: string | null = null;
      const next = [...picked];
      for (const f of files) {
        if (!/\.docx$/i.test(f.name)) problem = t("xfile.err_type").replace("{name}", f.name);
        else if (f.size > HV_FILE_MAX) problem = t("xfile.err_size").replace("{name}", f.name);
        else if (next.some((p) => p.name === f.name && p.size === f.size && p.lastModified === f.lastModified)) continue;
        else if (kept.length + next.length >= HV_FILES_MAX) problem = t("xfile.err_count").replace("{n}", String(HV_FILES_MAX));
        else next.push(f);
      }
      setPicked(next); setError(problem);
    },
    unpick(i: number) { setPicked(picked.filter((_, k) => k !== i)); setError(null); },
    removeKept(f: HvExpenseFile) { setKept(kept.filter((k) => k.id !== f.id)); setRemoved([...removed, f]); setError(null); },
    /** Sends the changes for a saved expense. Returns what went wrong, or null;
     *  what did go through is not sent again on the next try. */
    async commit(expenseId: string): Promise<string | null> {
      let now = kept;
      let doing = "";
      try {
        for (const f of removed) {
          doing = f.name;
          await removeHvExpenseFile(f.id);
          setRemoved((r) => r.filter((x) => x.id !== f.id));
        }
        for (const f of picked) {
          doing = f.name;
          now = [...now, await attachHvExpenseFile(expenseId, f)];
          setKept(now);
          setPicked((p) => p.filter((x) => x !== f));
        }
        return null;
      } catch (e) {
        return t("xfile.err_send").replace("{name}", doing).replace("{why}", e instanceof Error ? e.message : t("common.error"));
      }
    },
  };
}

/** `small`: the label and the documents on one slim line. */
export function FilePicker({ t, files, busy, small }: { t: T; files: ReturnType<typeof useExpenseFiles>; busy: boolean; small?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const chip = `flex max-w-full items-center gap-1 border text-[11px] ${small ? "rounded-md px-1.5 py-px" : "rounded-lg px-2 py-1"}`;
  const x = "shrink-0 rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40";
  return (
    <div className={small ? "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" : ""}>
      <span className={`font-medium text-slate-500 ${small ? "text-[10.5px]" : "mb-0.5 block text-[11px]"}`}>{t("xfile.label")}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {files.kept.map((f) => (
          <span key={f.id} className={`${chip} border-slate-200 bg-slate-50 text-slate-700`}>
            <FileText size={12} className="shrink-0 text-[#0a66c2]" /><span className="truncate">{f.name}</span>
            <button type="button" className={x} disabled={busy} onClick={() => files.removeKept(f)} aria-label={`${t("xfile.remove")} ${f.name}`}><X size={11} /></button>
          </span>
        ))}
        {files.picked.map((f, i) => (
          <span key={`${f.name}${f.lastModified}${f.size}`} className={`${chip} border-emerald-200 bg-emerald-50 text-emerald-800`}>
            <FileText size={12} className="shrink-0" /><span className="truncate">{f.name}</span>
            <span className="shrink-0 text-emerald-700">{size(f.size)}</span>
            <button type="button" className={x} disabled={busy} onClick={() => files.unpick(i)} aria-label={`${t("xfile.remove")} ${f.name}`}><X size={11} /></button>
          </span>
        ))}
        <button type="button" disabled={busy || files.kept.length + files.picked.length >= HV_FILES_MAX} onClick={() => ref.current?.click()}
          className={`flex items-center gap-1.5 border border-dashed border-slate-300 font-medium text-slate-600 hover:border-[#0a66c2] hover:text-[#0a66c2] disabled:opacity-40 ${small ? "rounded-md px-2 py-1 text-[11px] lg:py-px" : "rounded-lg px-2.5 py-1 text-xs"}`}>
          <Paperclip size={12} /> {t("xfile.attach")}
        </button>
        <input ref={ref} type="file" multiple hidden tabIndex={-1} aria-label={t("xfile.attach")}
          accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          onChange={(e) => { files.add(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
      </div>
      {files.error && <p role="alert" className="text-xs text-red-700">{files.error}</p>}
    </div>
  );
}

/** The documents of an expense in a list: a tap downloads one. */
export function FileLinks({ t, files, onError }: { t: T; files: HvExpenseFile[]; onError: (message: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!files.length) return <>-</>;
  async function open(f: HvExpenseFile) {
    setBusy(f.id);
    try { await downloadHvExpenseFile(f); }
    catch (e) { onError(e instanceof Error ? e.message : t("common.error")); }
    finally { setBusy(null); }
  }
  return (
    <span className="flex flex-wrap gap-x-2">
      {files.map((f) => (
        <button key={f.id} type="button" onClick={() => void open(f)} disabled={busy === f.id} title={`${t("xfile.download")} ${f.name} (${size(f.size)})`}
          className="flex max-w-[11rem] items-center gap-1 text-[#0a66c2] hover:underline disabled:opacity-50">
          {busy === f.id ? <Spinner size={11} /> : <FileText size={11} className="shrink-0" />}<span className="truncate">{f.name}</span>
        </button>
      ))}
    </span>
  );
}
