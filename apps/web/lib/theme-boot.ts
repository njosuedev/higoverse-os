// Shared by the server layout (inline <head> script) and lib/theme.ts.
export const THEME_KEY = "hgv_theme";

/**
 * Runs in <head> before the page paints, so there is no light flash in dark mode.
 * Dark mode belongs to the signed-in app only: the public pages (home, sign-in,
 * download, privacy, 404) are always light. "/" is the app only with the
 * signed-in cookie (otherwise next.config.ts rewrites it to the home page).
 * The app's sections are the folders of app/(dashboard).
 * Also what the loading frame (FrameSkeleton, globals.css) needs to know:
 * signed out, the kind of business last time, and no point of sale. And the
 * compact size (CompactView), so pages load small from the start.
 */
export const THEME_BOOT_SCRIPT = `(function(){var r=document.documentElement;try{var l=location.pathname;var app=/^[/](admin|attendance|business|declarations|expenses|income|items|ledger|messages|partners|payroll|proforma|purchases|reports|sales|settings|team)([/]|$)/.test(l)||(l==="/"&&/(^|; )hgv_signed_in=1/.test(document.cookie));var p=localStorage.getItem("hgv_theme");var d=app&&(p==="dark"||(p!=="light"&&window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches));r.dataset.theme=d?"dark":"light";if(!/(^|; )hgv_signed_in=1/.test(document.cookie))r.dataset.signedOut="";var b=(localStorage.getItem("hgv_business")||"").split(":");if(b[1])r.dataset.business=b[1];if(b[2]==="0")r.dataset.pos="off";if(app&&!/^[/]admin([/]|$)/.test(l))r.dataset.compact="";if(app){r.dataset.smart="";var u=(JSON.parse(localStorage.getItem("user")||"{}")||{}).role;if(l==="/"||/^[/]admin([/]|$)/.test(l)||(u==="accountant"&&b[1]==="car"))r.dataset.cards="";}var m=localStorage.getItem("hgv_menu");if(/^[0-9]+$/.test(m||""))r.style.setProperty("--hgv-menu",m);}catch(e){r.dataset.theme="light";}})();`;
