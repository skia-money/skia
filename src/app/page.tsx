"use client";

import { useEffect } from "react";

import { Toaster } from "@/components/ui/sonner";
import { Skeleton } from "@/components/ui/skeleton";
import { ActivityCard } from "@/components/wallet/activity-card";
import { Footer } from "@/components/wallet/footer";
import { Header } from "@/components/wallet/header";
import { InvoiceApiCard } from "@/components/wallet/invoice-api-card";
import { InvoiceDeskCard } from "@/components/wallet/invoice-desk-card";
import { LeaderboardCard } from "@/components/wallet/leaderboard-card";
import { Onboarding } from "@/components/wallet/onboarding";
import { PortfolioCard } from "@/components/wallet/portfolio-card";
import { RegistryCard } from "@/components/wallet/registry-card";
import { SmartWalletCard } from "@/components/wallet/smart-wallet-card";
import { SwapCard } from "@/components/wallet/swap-card";
import { TierCard } from "@/components/wallet/tier-card";
import { useWalletStore } from "@/components/wallet/use-wallet";
import { WebhooksCard } from "@/components/wallet/webhooks-card";

export default function Home() {
  const init = useWalletStore((s) => s.init);
  const initLoading = useWalletStore((s) => s.initLoading);
  const wallet = useWalletStore((s) => s.wallet);

  useEffect(() => {
    void init();
  }, [init]);

  return (
    <div className="relative flex min-h-screen flex-col">
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_60%_50%_at_50%_0%,rgba(16,185,129,0.07),transparent)]"
      />
      <Toaster theme="dark" position="bottom-right" richColors closeButton />
      <Header />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 lg:px-6 lg:py-8">
        {/* The Capital State Registry read path (launch product) is PUBLIC
            infrastructure — visible without a wallet, reads never gate. */}
        <RegistryCard />
        <div className="mt-6">
        {initLoading ? (
          <PageSkeleton />
        ) : !wallet ? (
          <Onboarding />
        ) : (
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
              <SwapCard />
              <InvoiceDeskCard />
              <InvoiceApiCard />
              <ActivityCard />
            </div>
            <div className="flex min-w-0 flex-col gap-6">
              <PortfolioCard />
              <SmartWalletCard />
              <TierCard />
              <LeaderboardCard />
              <WebhooksCard />
            </div>
          </div>
        )}
        </div>
      </main>
      <Footer />
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-3" aria-busy="true" aria-label="Loading wallet">
      <div className="flex flex-col gap-6 lg:col-span-2">
        <Skeleton className="h-[520px] rounded-xl" />
        <Skeleton className="h-72 rounded-xl" />
      </div>
      <div className="flex flex-col gap-6">
        <Skeleton className="h-56 rounded-xl" />
        <Skeleton className="h-44 rounded-xl" />
        <Skeleton className="h-52 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
      </div>
    </div>
  );
}
