// A page that fails because one of its code files didn't arrive: the tab runs
// an older version than the server's (a deploy happened since it opened), the
// server was restarting, or the connection dropped. Loading the page again
// fixes it, so that's done for the person, as soon as the server answers. Up
// to 3 times in 2 minutes; after that the error shows, so a real outage never
// loops.

const KEY = "hgv_chunk_reloads";
const WINDOW_MS = 120_000;
const MAX_RELOADS = 3;

export function isChunkError(error: unknown): boolean {
  const e = error as { name?: string; message?: string } | null;
  return e?.name === "ChunkLoadError"
    || /Loading (CSS )?chunk|Failed to load chunk|dynamically imported module|Importing a module script failed/i.test(e?.message ?? "");
}

/** When this tab reloaded for a missing file, lately. */
function recent(): number[] {
  try {
    const at = JSON.parse(sessionStorage.getItem(KEY) || "[]") as unknown;
    return Array.isArray(at) ? at.filter((x): x is number => typeof x === "number" && Date.now() - x < WINDOW_MS) : [];
  } catch {
    return [];
  }
}

/** Whether `error` is a missing code file that a reload should fix (not
 *  tried too often already). Reads only; see reloadForChunkError. */
export function chunkReloadDue(error: unknown): boolean {
  return typeof window !== "undefined" && isChunkError(error) && recent().length < MAX_RELOADS;
}

let reloading = false;

/** Loads the page again once the server answers, however long that takes:
 *  reloading before would leave a blank page, or the browser's own error page.
 *  Notes when, so it stops after a few tries. */
export async function reloadForChunkError(): Promise<void> {
  if (reloading) return;
  reloading = true;
  const before = recent();
  // The first time at once; a second failure means the server needs a moment.
  if (before.length) await new Promise((r) => setTimeout(r, before.length * 3000));
  for (;;) {
    try {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), 5000);
      const res = await fetch("/api/version", { cache: "no-store", signal: stop.signal }).finally(() => clearTimeout(timer));
      if (res.ok) break;
    } catch { /* not answering yet */ }
    await new Promise((r) => setTimeout(r, 2000));
  }
  try { sessionStorage.setItem(KEY, JSON.stringify([...before, Date.now()])); } catch { /* storage blocked */ }
  window.location.reload();
}
