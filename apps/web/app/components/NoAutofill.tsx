"use client";

import { useEffect } from "react";

// Passwords and sign-in codes keep the browser's help (password managers).
const KEEP = new Set(["current-password", "new-password", "one-time-code"]);
// Fields someone types into (not checkboxes, dates, files, buttons…).
const TYPED = new Set(["", "text", "email", "tel", "search", "url", "number"]);
const LOCK = "data-hgv-autofill-lock";

/** Ours to unlock: read-only until the person reaches the field. */
function unlock(e: Event) {
  const el = e.target;
  if (el instanceof HTMLInputElement && el.hasAttribute(LOCK)) {
    el.readOnly = false;
    el.removeAttribute(LOCK);
  }
}

function off(el: Element) {
  if (el instanceof HTMLFormElement) { el.setAttribute("autocomplete", "off"); return; }
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return;
  if (el instanceof HTMLInputElement && el.type === "password") return;
  if (KEEP.has(el.getAttribute("autocomplete") ?? "") || el.closest("[data-autofill='keep']")) return;
  if (el.getAttribute("autocomplete") !== "off") el.setAttribute("autocomplete", "off");
  // Password managers (Chrome's, 1Password, LastPass) ignore autocomplete=off
  // and put the saved login email into a search box or an Email field. They
  // never fill a read-only field: lock empty typed fields until reached.
  if (el instanceof HTMLInputElement && TYPED.has(el.getAttribute("type") ?? "")) {
    el.setAttribute("data-1p-ignore", "");
    el.setAttribute("data-lpignore", "true");
    el.setAttribute("data-form-type", "other");
    if (!el.readOnly && !el.value && document.activeElement !== el) {
      el.readOnly = true;
      el.setAttribute(LOCK, "");
    }
  }
}

/** No browser autofill on the app's forms: no suggestion lists over the
 *  fields, and no saved login email typed into a search box by itself.
 *  Covers fields that appear later too (dialogs, rows added to a form). */
export default function NoAutofill() {
  useEffect(() => {
    const sweep = (root: ParentNode) => root.querySelectorAll("form, input, textarea, select").forEach(off);
    sweep(document);
    const watch = new MutationObserver((changes) => {
      for (const c of changes) {
        c.addedNodes.forEach((n) => { if (n instanceof Element) { off(n); sweep(n); } });
      }
    });
    watch.observe(document.body, { childList: true, subtree: true });
    // pointerdown/touchstart come before focus, so phones still open the
    // keyboard; focus covers Tab and autoFocus.
    for (const ev of ["pointerdown", "touchstart", "focusin"]) document.addEventListener(ev, unlock, true);
    return () => {
      watch.disconnect();
      for (const ev of ["pointerdown", "touchstart", "focusin"]) document.removeEventListener(ev, unlock, true);
    };
  }, []);
  return null;
}
