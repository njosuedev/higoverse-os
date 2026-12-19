import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// The repo root has its own (empty) package-lock.json, which makes Next.js
// guess the root as the project folder. This app is self-contained here.
const appRoot = path.resolve(__dirname);

// One id per deployed version: the commit being built (the VPS builds from
// its git checkout). It names the build (.next/BUILD_ID, served by
// /api/version), is baked into the page as NEXT_PUBLIC_BUILD_ID so an open
// tab knows which version it runs, and is Next.js's deploymentId: a tab
// still on the old version navigates with a full page load instead of
// fetching code files the new build no longer has ("This page couldn't
// load"). The same for every build worker, so never time-based.
function buildId(): string {
  if (process.env.NEXT_DEPLOYMENT_ID) return process.env.NEXT_DEPLOYMENT_ID;
  try {
    return execSync("git rev-parse --short=12 HEAD", { cwd: appRoot, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "local";
  }
}
const BUILD_ID = buildId();

// The folder this version is built into or runs from. On the server there are
// two, and .dist-dir names the live one, so a build never empties the folder
// the site is running from (deploy/build-web.sh). Everywhere else: .next.
function distDir(): string {
  if (process.env.HGV_DIST_DIR) return process.env.HGV_DIST_DIR;
  try {
    return readFileSync(path.join(appRoot, ".dist-dir"), "utf8").trim() || ".next";
  } catch {
    return ".next";
  }
}

const nextConfig: NextConfig = {
  turbopack: { root: appRoot },
  outputFileTracingRoot: appRoot,
  distDir: distDir(),

  generateBuildId: async () => BUILD_ID,
  deploymentId: BUILD_ID,
  env: { NEXT_PUBLIC_BUILD_ID: BUILD_ID },

  // Next.js 16.4+ checks for security advisories during `next build` and
  // fails the build when one matches the installed version. That took the
  // site down on 2026-12-15 (the old build was cleared, the new one never
  // finished). Upgrade Next.js deliberately instead; never mid-deploy.
  experimental: { agentUpgrade: false },

  // No "X-Powered-By: Next.js": it only tells scanners what to try.
  poweredByHeader: false,

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // HTTPS only, remembered for a year (Cloudflare and nginx already redirect http).
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
          // Browsers must not guess file types (an upload can't run as a script).
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Other sites can't show Higoverse inside a frame (clickjacking).
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          // Links to other sites carry only the domain, never the page address.
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Camera, microphone and location only for Higoverse's own pages (receipt photos, map picker).
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()" },
        ],
      },
    ];
  },

  images: {
    // Only the site's own files go through the image optimizer (product and
    // shop images are data URIs). No remote hosts: with "**" the server would
    // fetch any URL anyone asked for. Add a specific host here if ever needed.
    remotePatterns: [],
    dangerouslyAllowSVG: false,
  },

  async redirects() {
    return [
      // One address for the whole site: www.higoverse.com moves to
      // higoverse.com (permanently, so search engines keep only one).
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.higoverse.com" }],
        destination: "https://higoverse.com/:path*",
        permanent: true,
      },
      { source: "/SaleManagement",     destination: "/sales",     permanent: true },
      { source: "/ItemManagement",     destination: "/items",     permanent: true },
      { source: "/PartnerManagement",  destination: "/partners",  permanent: true },
      { source: "/PurchaseManagement", destination: "/purchases", permanent: true },
      { source: "/ExpenseManagement",  destination: "/expenses",  permanent: true },
      // higoverse.com/ is the dashboard for people signed in on this browser
      // and the sign-in page for everyone else, search engines included.
      // Sign-in lives in the browser, so a yes/no cookie set at sign-in
      // (lib/auth.ts SIGNED_IN_COOKIE) decides. Not permanent: it depends
      // on the visitor.
      {
        source: "/",
        missing: [{ type: "cookie", key: "hgv_signed_in", value: "1" }],
        destination: "/login",
        permanent: false,
      },
      // The old public home page.
      { source: "/welcome", destination: "/login", permanent: true },
      // Addresses people type or other sites guess, sent to the real page
      // instead of "not found". Accounts are made by Higoverse, so sign-up
      // goes to sign-in, which explains how to get one.
      ...["/home", "/signin", "/sign-in", "/log-in", "/signup", "/sign-up", "/register"].map(
        (source) => ({ source, destination: "/login", permanent: true }),
      ),
      ...["/forgot", "/forgot_password", "/reset-password", "/password-reset", "/reset"].map(
        (source) => ({ source, destination: "/forgot-password", permanent: true }),
      ),
      { source: "/downloads",       destination: "/download",  permanent: true },
      { source: "/solution",        destination: "/solutions", permanent: true },
      { source: "/privacy-policy",  destination: "/privacy",   permanent: true },
      // Dashboard now lives at the root URL, not /dashboard.
      { source: "/dashboard",          destination: "/",          permanent: true },
      // Higoverse dropped the public marketplace — old shared links now
      // land on the dashboard instead of 404ing.
      { source: "/marketplace",         destination: "/", permanent: true },
      { source: "/marketplace/:shopId", destination: "/", permanent: true },
      { source: "/suppliers",           destination: "/", permanent: true },
      { source: "/shop/:shopId",        destination: "/", permanent: true },
    ];
  },

  async rewrites() {
    // Same-origin service paths. On the VPS nginx answers /svc/* before
    // requests ever reach Next.js; in local development these rewrites play
    // the same role and forward to the services on their usual ports.
    //
    // HGV_API_ORIGIN (e.g. https://higoverse.com/svc, set in
    // .env.development.local) sends them to a deployed server instead, for
    // working on the frontend without running the services. That is live
    // data: anything changed while testing changes it for real.
    const remote = process.env.HGV_API_ORIGIN?.replace(/\/+$/, "");
    const local = (port: number) => `http://127.0.0.1:${port}`;
    const services: [string, number][] = [
      ["auth", 8000], ["products", 8001], ["suppliers", 8002], ["sales", 8003], ["purchases", 8004],
      ["expenses", 8005], ["settings", 8006], ["shops", 8007], ["reports", 8008],
    ];
    const target = (name: string, port: number) => (remote ? `${remote}/${name}` : local(port));
    return {
      beforeFiles: [],
      afterFiles: [
      // Short catalogue links: higoverse.com/c/<code> is the catalogue page
      // (app/catalogue/[token]); the address stays short.
      { source: "/c/:code", destination: "/catalogue/:code" },
      { source: "/c/:code/:rest*", destination: "/catalogue/:code/:rest*" },
      ...services.map(([name, port]) => ({ source: `/svc/${name}/:path*`, destination: `${target(name, port)}/:path*` })),
      {
        source: "/api/expenses/:path*",
        destination: `${process.env.NEXT_PUBLIC_API_EXPENSES || target("expenses", 8005)}/:path*`,
      },
      {
        source: "/api/purchases/:path*",
        destination: `${process.env.NEXT_PUBLIC_API_PURCHASES || target("purchases", 8004)}/:path*`,
      },
      ],
    };
  },
};

export default nextConfig;
