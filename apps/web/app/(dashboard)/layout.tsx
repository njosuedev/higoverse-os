import type { Metadata, Viewport } from "next";
import AuthGuard from "@/app/components/AuthGuard";
import HeartbeatManager from "@/app/components/dashboard/HeartbeatManager";
import LiveManager from "@/app/components/dashboard/LiveManager";
import ClientProviders from "@/app/components/dashboard/ClientProviders";
import DashboardHeader from "@/app/components/dashboard/DashboardHeader";
import CompactView from "@/app/components/dashboard/CompactView";
import TableCards from "@/app/components/dashboard/TableCards";
import PosDock from "@/app/components/dashboard/PosPanel";
import PageLoad from "@/app/components/dashboard/PageLoad";
import ExpensesOnlyGuard from "@/app/components/dashboard/ExpensesOnlyGuard";
import ActivityTracker from "@/app/components/dashboard/ActivityTracker";
import NoAutofill from "@/app/components/NoAutofill";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

// Edge to edge on phones, like the app: the page runs under the notch and
// the gesture bar, and the header and tab bar pad themselves by the
// phone's safe-area insets (env(safe-area-inset-*) only report them with
// viewport-fit=cover). Merged into the root layout's viewport.
export const viewport: Viewport = { viewportFit: "cover" };

// Everything under this route group is the private business dashboard —
// AuthGuard lives here (not the root layout). Phones are supported.
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGuard>
      <ClientProviders>
        <HeartbeatManager />
        <LiveManager />
        <ActivityTracker />
        <NoAutofill />
        <TableCards />
        <CompactView />
        <DashboardHeader />
        <PageLoad><ExpensesOnlyGuard>{children}</ExpensesOnlyGuard></PageLoad>
        <PosDock />
      </ClientProviders>
    </AuthGuard>
  );
}
