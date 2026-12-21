// The server's recent answers, so a page opened again shows at once.
//
// Used only when a page has just been opened, and only while the live
// connection is up: any saved change (this tab's or anyone's, see lib/live.ts)
// forgets every answer, so what is shown is what a new request would return.
// The Refresh button, the timer and live reloads always ask the server.
// Kept in memory only; gone when the tab closes or the person signs out.

const FRESH_MS = 60_000;      // never older than this, whatever happens
const OPENING_MS = 1_500;     // how long a page counts as "just opened"
const MAX_CHARS = 1_000_000;  // one answer
const MAX_ENTRIES = 60;

interface Answer { at: number; body: string; type: string }

const answers = new Map<string, Answer>();
const inflight = new Map<string, { gen: number; res: Promise<Response> }>();
let trusted = false;
let gen = 0;            // goes up with every change: an older request's answer is not kept
let path = "";
let openedAt = 0;

// Files, messages, sessions and the admin's screens always ask the server.
const NEVER = /\/chat\/|\/auth\/api\/v1\/auth\/|\/admin\/|\/activity|\/ebm|app-updates|export|download|pdf|excel|\/proof/i;
// Requests that change nothing people see.
const QUIET = /\/heartbeat|\/activity(\?|$)|\/chat\/|\/auth\/refresh/;

export function forgetAnswers() { gen += 1; answers.clear(); }
export function setAnswersTrusted(on: boolean) { trusted = on; if (!on) forgetAnswers(); }

/** Sends the request, or answers from memory; two parts of a page asking the
 *  same thing at once share one request. `who` keeps accounts apart. */
export async function answer(who: string, input: string, init: RequestInit, send: () => Promise<Response>): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  if (method !== "GET") {
    if (QUIET.test(input)) return send();
    forgetAnswers();
    try { return await send(); } finally { forgetAnswers(); }
  }
  if (typeof window === "undefined" || init.signal || NEVER.test(input)) return send();

  if (window.location.pathname !== path) { path = window.location.pathname; openedAt = Date.now(); }
  const key = `${who} ${input}`;
  if (trusted && Date.now() - openedAt < OPENING_MS) {
    const a = answers.get(key);
    if (a && Date.now() - a.at < FRESH_MS) return new Response(a.body, { status: 200, headers: { "Content-Type": a.type } });
  }

  const going = inflight.get(key);
  if (going && going.gen === gen) return (await going.res).clone();
  const mine = { gen, res: send() };
  inflight.set(key, mine);
  try {
    const res = await mine.res;
    if (res.status === 200 && (res.headers.get("content-type") ?? "").includes("json")) void keep(key, mine.gen, res.clone());
    return res.clone();
  } finally {
    if (inflight.get(key) === mine) inflight.delete(key);
  }
}

async function keep(key: string, asked: number, res: Response) {
  const at = Date.now();
  const body = await res.text().catch(() => null);
  if (body === null || !trusted || asked !== gen || body.length > MAX_CHARS) return;
  answers.delete(key);
  answers.set(key, { at, body, type: res.headers.get("content-type") ?? "application/json" });
  if (answers.size > MAX_ENTRIES) answers.delete(answers.keys().next().value as string);
}
