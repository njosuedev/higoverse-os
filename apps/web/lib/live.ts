// The live connection to the server (sale-service's /ws, see
// backend/sale-service/app/realtime.py), one per tab. Two things use it:
// chat and the bell (onLive), and every page (onDataChanged): the server says
// "changed" after each saved change, whoever made it, and pages load again.
import { SALE_API } from "@/lib/api-config";
import { getToken } from "@/lib/auth";
import { forgetAnswers, setAnswersTrusted } from "@/lib/answers";
import { refreshAccessToken } from "@/lib/session";

export interface LiveMessage {
  type?: string;
  data?: Record<string, unknown>;
  online?: { id: string }[];
  [k: string]: unknown;
}

/** What changed: the service that saved it. */
export type Area = "auth" | "expense" | "product" | "purchase" | "sale" | "settings" | "shop" | "supplier";

const listeners = new Set<(m: LiveMessage) => void>();
const dataListeners = new Set<(area: Area | null) => void>();
let ws: WebSocket | null = null;
let ping: ReturnType<typeof setInterval> | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let backoff = 1000;
let wanted = false;
let wasLive = false;
const statusListeners = new Set<() => void>();
let hello: LiveMessage | null = null;   // who is online, for those who listen later

/** Every message from the server. Starts with who is online, if connected. */
export function onLive(fn: (m: LiveMessage) => void): () => void {
  listeners.add(fn);
  if (hello) fn(hello);
  return () => { listeners.delete(fn); };
}

/** Someone saved something. `null`: changes may have been missed, load anyway. */
export function onDataChanged(fn: (area: Area | null) => void): () => void {
  dataListeners.add(fn);
  return () => { dataListeners.delete(fn); };
}

/** Is this tab connected right now? For the small "Live" dot. */
export const isLive = () => hello !== null;
export function onLiveStatus(fn: () => void): () => void {
  statusListeners.add(fn);
  return () => { statusListeners.delete(fn); };
}
function setHello(m: LiveMessage | null) {
  hello = m;
  statusListeners.forEach((l) => l());
}

function changed(area: Area | null) {
  forgetAnswers();
  dataListeners.forEach((l) => l(area));
}

export function startLive() {
  wanted = true;
  if (retry) { clearTimeout(retry); retry = null; }
  connect();
}

export function stopLive() {
  wanted = false;
  if (ping) clearInterval(ping);
  if (retry) clearTimeout(retry);
  ping = retry = null;
  if (ws) { ws.onclose = null; ws.onmessage = null; ws.close(); }
  ws = null;
  setHello(null);
  wasLive = false;
  backoff = 1000;
  setAnswersTrusted(false);
}

function connect() {
  if (typeof window === "undefined" || ws || !wanted) return;
  const base = SALE_API.startsWith("http") ? SALE_API.replace(/^http/, "ws") : `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${SALE_API}`;
  const sock = new WebSocket(`${base}/ws`);
  ws = sock;
  sock.onopen = () => {
    if (ws !== sock) return;
    sock.send(JSON.stringify({ type: "auth", token: getToken() }));
    ping = setInterval(() => { if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: "ping" })); }, 25_000);
  };
  sock.onmessage = (ev) => {
    let msg: LiveMessage;
    try { msg = JSON.parse(String(ev.data)); } catch { return; }
    if (msg.type === "hello") {
      backoff = 1000;
      setHello(msg);
      forgetAnswers();   // from before the connection: may be out of date
      setAnswersTrusted(true);
      if (wasLive) changed(null);   // back after a drop: changes were missed
      wasLive = true;
    } else if (msg.type === "presence" && hello) {
      hello = { ...hello, online: msg.online };
    } else if (msg.type === "changed") {
      changed((msg.data?.area as Area | undefined) ?? null);
      return;
    } else if (msg.type === "resync") {
      changed(null);
    }
    listeners.forEach((l) => l(msg));
  };
  sock.onclose = async (ev) => {
    if (ws !== sock) return;
    if (ping) clearInterval(ping);
    ping = null;
    ws = null;
    setHello(null);
    setAnswersTrusted(false);
    if (ev.code === 4001) await refreshAccessToken(getToken()).catch(() => null);
    if (ev.code === 4003 || !wanted || ws) return;   // 4003: no business to follow
    retry = setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 30_000);
  };
}
