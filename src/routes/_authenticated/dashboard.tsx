import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { BadgeCheck, CircleDollarSign, Eye, Film, Plus, Wallet } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useLoopAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import {
  CREATOR_REVENUE_SHARE,
  ESTIMATED_GROSS_ZAR_PER_THOUSAND_IMPRESSIONS,
} from "@/lib/video-rules";
import type { Tables } from "@/integrations/supabase/types";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Creator studio — Loop" },
      { name: "description", content: "Track your videos, monetized views, and earnings on Loop." },
    ],
  }),
  component: DashboardPage,
});

const MIN_PAYOUT_ZAR = 18; // $1 USD equivalent

type DashboardData = {
  profile: Tables<"profiles"> | null;
  videos: Tables<"videos">[];
  totalMonetizedViews: number;
  totalViews: number;
  pendingPayouts: number;
  payoutRequests: Tables<"payout_requests">[];
};

function formatZar(value: number): string {
  return new Intl.NumberFormat("en-ZA", {
    style: "currency",
    currency: "ZAR",
    minimumFractionDigits: 2,
  }).format(value);
}

function estimateEarnings(monetizedViews: number): number {
  return (monetizedViews / 1000) * ESTIMATED_GROSS_ZAR_PER_THOUSAND_IMPRESSIONS * CREATOR_REVENUE_SHARE;
}

function DashboardPage() {
  const { user } = useLoopAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingBank, setSavingBank] = useState(false);
  const [bankForm, setBankForm] = useState({
    bank_holder: "",
    bank_name: "",
    account_number: "",
    branch_code: "",
  });
  const [requestingPayout, setRequestingPayout] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    void loadDashboard(user.id).then((result) => {
      if (!active) return;
      setData(result);
      if (result.profile) {
        setBankForm({
          bank_holder: result.profile.bank_holder ?? "",
          bank_name: result.profile.bank_name ?? "",
          account_number: result.profile.account_number ?? "",
          branch_code: result.profile.branch_code ?? "",
        });
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [user]);

  async function loadDashboard(userId: string): Promise<DashboardData> {
    const { data: profile } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .maybeSingle();

    const { data: videos } = await supabase
      .from("videos")
      .select("*")
      .eq("creator_id", userId)
      .order("created_at", { ascending: false });

    const { data: payoutRequests } = await supabase
      .from("payout_requests")
      .select("*")
      .eq("creator_id", userId)
      .order("created_at", { ascending: false });

    const totalViews = videos?.reduce((sum, v) => sum + (v.view_count ?? 0), 0) ?? 0;
    const totalMonetizedViews = videos?.reduce((sum, v) => sum + (v.monetized_views_count ?? 0), 0) ?? 0;
    const pendingPayouts = payoutRequests
      ?.filter((p) => p.status !== "rejected")
      .reduce((sum, p) => sum + Number(p.amount_zar), 0) ?? 0;

    return {
      profile: profile as Tables<"profiles"> | null,
      videos: (videos ?? []) as Tables<"videos">[],
      totalMonetizedViews,
      totalViews,
      pendingPayouts,
      payoutRequests: (payoutRequests ?? []) as Tables<"payout_requests">[],
    };
  }

  async function saveBankDetails() {
    if (!user) return;
    setSavingBank(true);
    const { error } = await supabase
      .from("profiles")
      .update({
        bank_holder: bankForm.bank_holder.trim() || null,
        bank_name: bankForm.bank_name.trim() || null,
        account_number: bankForm.account_number.trim() || null,
        branch_code: bankForm.branch_code.trim() || null,
      })
      .eq("id", user.id);
    setSavingBank(false);
    if (error) {
      toast.error("Could not save bank details. Try again.");
      return;
    }
    toast.success("Bank EFT details saved.");
  }

  async function requestPayout() {
    if (!user) return;
    const earnings = estimateEarnings(data?.totalMonetizedViews ?? 0);
    const available = earnings - (data?.pendingPayouts ?? 0);
    if (available < MIN_PAYOUT_ZAR) {
      toast.error("You need at least $1 (R 18,00) in available earnings to request a payout.");
      return;
    }
    setRequestingPayout(true);
    const { error } = await supabase
      .from("payout_requests")
      .insert({ creator_id: user.id, amount_zar: Number(available.toFixed(2)) });
    setRequestingPayout(false);
    if (error) {
      toast.error(error.message || "Payout request could not be submitted.");
      return;
    }
    toast.success("Payout request submitted. Loop Media will process it within 3 business days.");
    if (user) {
      const refreshed = await loadDashboard(user.id);
      setData(refreshed);
    }
  }

  if (loading) {
    return (
      <main className="mx-auto max-w-5xl px-4 pb-24 pt-8 sm:px-6">
        <Skeleton className="mb-6 h-10 w-64" />
        <div className="grid gap-4 sm:grid-cols-3">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
        <Skeleton className="mt-6 h-64" />
      </main>
    );
  }

  if (!data) return null;

  const earnings = estimateEarnings(data.totalMonetizedViews);
  const available = Math.max(0, earnings - data.pendingPayouts);
  const canPayout = available >= MIN_PAYOUT_ZAR;

  return (
    <main className="mx-auto max-w-5xl px-4 pb-24 pt-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-primary">Creator studio</p>
          <h1 className="mt-1 text-3xl font-extrabold">Your dashboard</h1>
          <p className="mt-1 text-sm text-muted-foreground">Track views, earnings, and payouts in South African Rand.</p>
        </div>
        <Button asChild>
          <Link to="/upload"><Plus className="size-4" /> Upload a video</Link>
        </Button>
      </div>

      <section className="mb-8 grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center gap-3 pb-2">
            <Eye className="size-5 text-primary" />
            <CardTitle className="text-sm font-medium text-muted-foreground">Monetized views</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-extrabold">{data.totalMonetizedViews.toLocaleString()}</p>
            <p className="mt-1 text-xs text-muted-foreground">{data.totalViews.toLocaleString()} total views</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center gap-3 pb-2">
            <CircleDollarSign className="size-5 text-primary" />
            <CardTitle className="text-sm font-medium text-muted-foreground">Estimated earnings</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-extrabold">{formatZar(earnings)}</p>
            <p className="mt-1 text-xs text-muted-foreground">70% creator revenue share</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center gap-3 pb-2">
            <Wallet className="size-5 text-primary" />
            <CardTitle className="text-sm font-medium text-muted-foreground">Available for payout</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-extrabold">{formatZar(available)}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {data.pendingPayouts > 0 ? `${formatZar(data.pendingPayouts)} requested` : "Cash out from $1 (R 18,00)"}
            </p>
          </CardContent>
        </Card>
      </section>

      <div className="mb-8 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>South African Bank EFT details</CardTitle>
            <CardDescription>Loop Media pays out via EFT to your South African bank account.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="bank-holder">Account holder name</Label>
              <Input
                id="bank-holder"
                placeholder="Jane Doe"
                value={bankForm.bank_holder}
                onChange={(e) => setBankForm((f) => ({ ...f, bank_holder: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bank-name">Bank name</Label>
              <Input
                id="bank-name"
                placeholder="FNB / Capitec / Standard Bank"
                value={bankForm.bank_name}
                onChange={(e) => setBankForm((f) => ({ ...f, bank_name: e.target.value }))}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="account-number">Account number</Label>
                <Input
                  id="account-number"
                  placeholder="1234567890"
                  value={bankForm.account_number}
                  onChange={(e) => setBankForm((f) => ({ ...f, account_number: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="branch-code">Branch code</Label>
                <Input
                  id="branch-code"
                  placeholder="250655"
                  value={bankForm.branch_code}
                  onChange={(e) => setBankForm((f) => ({ ...f, branch_code: e.target.value }))}
                />
              </div>
            </div>
            <Button onClick={saveBankDetails} disabled={savingBank}>
              {savingBank ? "Saving..." : "Save bank details"}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Payout</CardTitle>
            <CardDescription>Request a payout as soon as your available balance reaches $1 (R 18,00).</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg border bg-muted/40 p-4">
              <p className="text-xs text-muted-foreground">Available balance</p>
              <p className="mt-1 text-2xl font-extrabold">{formatZar(available)}</p>
            </div>
            <Button className="w-full" disabled={!canPayout || requestingPayout} onClick={requestPayout}>
              {requestingPayout ? "Submitting..." : "Request payout (min $1 / R 18,00)"}
            </Button>
            {!canPayout && (
              <p className="text-xs text-muted-foreground">
                Earn at least {formatZar(Math.max(0, MIN_PAYOUT_ZAR - available))} more to unlock payouts.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      <section className="mb-8">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-bold">Your videos</h2>
          <span className="text-sm text-muted-foreground">{data.videos.length} uploaded</span>
        </div>
        {data.videos.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12 text-center">
              <Film className="mb-3 size-8 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">You have not uploaded any videos yet.</p>
              <Button asChild className="mt-4">
                <Link to="/upload">Upload your first video</Link>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.videos.map((v) => (
              <Card key={v.id} className="overflow-hidden">
                <CardContent className="p-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <Badge variant={v.tier === "monetized" ? "default" : "secondary"} className="gap-1">
                      {v.tier === "monetized" && <BadgeCheck className="size-3" />}
                      {v.tier === "monetized" ? "Monetized" : "Standard"}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {Math.floor(v.duration_seconds / 60)}:{(v.duration_seconds % 60).toString().padStart(2, "0")}
                    </span>
                  </div>
                  <Link to="/watch/$videoId" params={{ videoId: v.id }} className="font-semibold hover:underline">
                    {v.title}
                  </Link>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {v.view_count.toLocaleString()} views · {v.monetized_views_count.toLocaleString()} monetized
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <Alert>
        <AlertTitle>Earnings are estimates</AlertTitle>
        <AlertDescription>
          Earnings shown are estimates based on a 70% creator revenue share of verified ad revenue generated by your monetized views, paid in South African Rand (ZAR). Final amounts depend on verified ad impressions. Payouts are processed by Loop Media within 3 business days once your balance reaches $1 (R 18,00).
        </AlertDescription>
      </Alert>
    </main>
  );
}
