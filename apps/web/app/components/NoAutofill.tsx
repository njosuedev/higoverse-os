"use client";

import { useEffect } from "react";

// Passwords and sign-in codes keep the browser's help (password managers).
const KEEP = new Set(["current-password", "new-password", "one-time-code"]);

function off(el: Element) {
  if (el instanceof HTMLFormElement) { el.setAttribute("autocomplete", "off"); return; }
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return;
  if (el instanceof HTMLInputElement && el.type === "password") return;
  if (KEEP.has(el.getAttribute("autocomplete") ?? "") || el.closest("[data-autofill='keep']")) return;
  if (el.getAttribute("autocomplete") !== "off") el.setAttribute("autocomplete", "off");
}

/** No browser suggestions (saved names, addresses, emails, phones) on the
 *  app's forms: they cover the fields and fill in someone else's details.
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
    return () => watch.disconnect();
  }, []);
  return null;
}
