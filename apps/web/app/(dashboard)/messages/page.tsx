"use client";

// Messages between the people of a car company (components/chat/MessagesView).

import { Suspense, useEffect } from "react";
import { useRouter } from "next/navigation";
import MessagesView from "@/app/components/chat/MessagesView";
import { MessagesSkeleton } from "@/app/components/dashboard/PageSkeletons";
import { useLanguage } from "@/lib/language-context";
import { usePageLoading } from "@/lib/page-load";
import { useShop } from "@/lib/shop-context";

export default function MessagesPage() {
  // Messages are for car companies only; shops go back to Home.
  const { layout } = useLanguage();
  const { loading } = useShop();
  const router = useRouter();
  const allowed = !loading && layout === "car";
  useEffect(() => { if (!loading && layout !== "car") router.replace("/"); }, [loading, layout, router]);
  usePageLoading(!allowed);
  if (loading) return <MessagesSkeleton />;
  if (!allowed) return null;
  return <Suspense fallback={<MessagesSkeleton />}><MessagesView /></Suspense>;
}
