import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [
      { title: "Terms of Service — Loop" },
      { name: "description", content: "Loop Media terms of service for creators and viewers." },
    ],
  }),
  component: TermsPage,
});

function TermsPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 pb-24 pt-10 sm:px-6">
      <Button asChild variant="ghost" size="sm" className="mb-6">
        <Link to="/"><ArrowLeft className="size-4" /> Back to Loop</Link>
      </Button>
      <h1 className="text-3xl font-extrabold">Terms of Service</h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated: November 2026</p>

      <div className="prose prose-sm mt-8 max-w-none space-y-6 text-foreground/90">
        <section>
          <h2 className="text-xl font-bold">1. About Loop</h2>
          <p className="mt-2 leading-7">
            Loop is a short-video platform operated by <strong>Loop Media</strong> that lets creators upload videos,
            build an audience, and earn money from monetized views. By using Loop, you agree to these terms.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-bold">2. Accounts</h2>
          <p className="mt-2 leading-7">
            You must be at least 13 years old to create a Loop account. When you sign up, you choose a unique
            @username and provide a valid email and password. You are responsible for keeping your account secure.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-bold">3. Uploading videos</h2>
          <p className="mt-2 leading-7">
            You may upload MP4, MOV, or WebM files up to 25 MB each. Videos must be at least 60 seconds long to
            qualify for monetization. You can upload at most 2 videos every 24 hours. You must own or have the rights
            to all content you upload. Loop Media may remove content that violates these terms.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-bold">4. Earnings and payouts</h2>
          <p className="mt-2 leading-7">
            Creators earn a 70% revenue share on monetized views, calculated at a flat rate of R25 per 1,000 monetized
            views (CPM), paid in South African Rand (ZAR). A monetized view requires at least 5 seconds of active
            playback with the browser tab visible. Self-views (a creator watching their own video) are never counted.
            You can request a payout once your available balance reaches R350. Payouts are made via EFT to your South
            African bank account within 3 business days.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-bold">5. Acceptable use</h2>
          <p className="mt-2 leading-7">
            You may not attempt to artificially inflate view counts, use bots or automated systems, or manipulate the
            platform's fraud-prevention systems. Loop Media reserves the right to withhold earnings and suspend
            accounts that violate these rules.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-bold">6. Contact</h2>
          <p className="mt-2 leading-7">
            Loop Media operates the Loop platform. For questions about these terms, contact us through the platform.
          </p>
        </section>
      </div>
    </main>
  );
}
