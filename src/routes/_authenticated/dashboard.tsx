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
  PAYOUT_THRESHOLD_ZAR,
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
    if (available < PAYOUT_THRESHOLD_ZAR) {
      toast.error("You need at least R350 in available earnings to request a payout.");
      return;
    }
    setRequestingPayout(true);
    const { error } = await supabase
      .from("payout_requests")
      .insert({ creator_id: user.id, amount_zar: Math.floor(available) });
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
  const canPayout = available >= PAYOUT_THRESHOLD_ZAR;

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
            <p className="mt-1 text-xs text-muted-foreground">70% creator share · R25 CPM</p>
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
              {data.pendingPayouts > 0 ? `${formatZar(data.pendingPayouts)} pending` : "No pending requests"}
            </p>
          </CardContent>
        </Card>
      </section>

      <section className="mb-8">
        <Card>
          <CardHeader>
            <CardTitle>South African Bank EFT details</CardTitle>
            <CardDescription>Loop Media pays out via EFT to your South African bank account.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="bank_holder">Account holder name</Label>
              <Input id="bank_holder" value={bankForm.bank_holder} onChange={(e) => setBankForm((f) => ({ ...f, bank_holder: e.target.value }))} placeholder="Jane Doe" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="bank_name">Bank name</Label>
              <Input id="bank_name" value={bankForm.bank_name} onChange={(e) => setBankForm((f) => ({ ...f, bank_name: e.target.value }))} placeholder="FNB / Capitec / Standard Bank" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="account_number">Account number</Label>
              <Input id="account_number" value={bankForm.account_number} onChange={(e) => setBankForm((f) => ({ ...f, account_number: e.target.value }))} placeholder="1234567890" inputMode="numeric" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="branch_code">Branch code</Label>
              <Input id="branch_code" value={bankForm.branch_code} onChange={(e) => setBankForm((f) => ({ ...f, branch_code: e.target.value }))} placeholder="250655" inputMode="numeric" />
            </div>
            <div className="sm:col-span-2">
              <Button onClick={saveBankDetails} disabled={savingBank}>
                {savingBank ? "Saving…" : "Save bank details"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </section>

      <section className="mb-8">
        <Card>
          <CardHeader>
            <CardTitle>Payout</CardTitle>
            <CardDescription>
              Request a payout once your available balance reaches {formatZar(PAYOUT_THRESHOLD_ZAR)}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <p className="text-sm text-muted-foreground">Available balance</p>
                <p className="text-2xl font-extrabold">{formatZar(available)}</p>
              </div>
              <Button onClick={requestPayout} disabled={!canPayout || requestingPayout}>
                {requestingPayout ? "Submitting…" : `Request payout (min ${formatZar(PAYOUT_THRESHOLD_ZAR)})`}
              </Button>
              {!canPayout && (
                <p className="text-sm text-muted-foreground">
                  Earn at least {formatZar(PAYOUT_THRESHOLD_ZAR)} more to unlock payouts.
                </p>
              )}
            </div>
            {data.payoutRequests.length > 0 && (
              <div className="mt-6 space-y-2">
                <p className="text-sm font-semibold">Payout history</p>
                {data.payoutRequests.map((req) => (
                  <div key={req.id} className="flex items-center justify-between border-b border-border pb-2 text-sm">
                    <span>{formatZar(Number(req.amount_zar))}</span>
                    <Badge variant={req.status === "paid" ? "default" : req.status === "rejected" ? "destructive" : "secondary"}>
                      {req.status}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {new Date(req.created_at).toLocaleDateString("en-ZA")}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      <section>
        <h2 className="mb-4 text-xl font-bold">Your videos</h2>
        {data.videos.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
              <Film className="size-10 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">You have not uploaded any videos yet.</p>
              <Button asChild><Link to="/upload"><Plus className="size-4" /> Upload your first video</Link></Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.videos.map((video) => (
              <Card key={video.id}>
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="text-base">{video.title}</CardTitle>
                    <Badge variant={video.status === "published" ? "default" : "secondary"}>
                      {video.status}
                    </Badge>
                  </div>
                  <CardDescription className="flex items-center gap-1 text-xs">
                    <BadgeCheck className="size-3" /> {video.tier === "monetized" ? "Monetized" : "Standard"}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <div>
                      <p className="text-xs text-muted-foreground">Views</p>
                      <p className="font-semibold">{video.view_count.toLocaleString()}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Monetized</p>
                      <p className="font-semibold">{video.monetized_views_count.toLocaleString()}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Duration</p>
                      <p className="font-semibold">{Math.floor(video.duration_seconds / 60)}:{(video.duration_seconds % 60).toString().padStart(2, "0")}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Earnings</p>
                      <p className="font-semibold">{formatZar(estimateEarnings(video.monetized_views_count))}</p>
                    </div>
                  </div>
                  {video.status === "published" && (
                    <Button asChild variant="outline" size="sm" className="mt-3 w-full">
                      <Link to="/watch/$videoId" params={{ videoId: video.id }}>Watch</Link>
                    </Button>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <Alert className="mt-8">
        <AlertTitle>Earnings are estimates</AlertTitle>
        <AlertDescription>
          Earnings shown are estimates based on a flat R25 CPM and 70% creator revenue share, paid in South African Rand (ZAR).
          Final amounts depend on verified ad impressions. Payouts are processed by Loop Media within 3 business days.
        </AlertDescription>
      </Alert>
    </main>
  );
}
