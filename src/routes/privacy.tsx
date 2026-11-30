import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy — Loop" },
      { name: "description", content: "Loop Media privacy policy for creators and viewers." },
    ],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 pb-24 pt-10 sm:px-6">
      <Button asChild variant="ghost" size="sm" className="mb-6">
        <Link to="/"><ArrowLeft className="size-4" /> Back to Loop</Link>
      </Button>
      <h1 className="text-3xl font-extrabold">Privacy Policy</h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated: November 2026</p>

      <div className="prose prose-sm mt-8 max-w-none space-y-6 text-foreground/90">
        <section>
          <h2 className="text-xl font-bold">1. Who we are</h2>
          <p className="mt-2 leading-7">
            Loop is operated by <strong>Loop Media</strong>. This policy explains what information we collect and how
            we use it.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-bold">2. Information we collect</h2>
          <ul className="mt-2 list-disc space-y-1 pl-6 leading-7">
            <li>Account information: your email address and chosen @username.</li>
            <li>Video uploads: the video files and titles you publish.</li>
            <li>Bank EFT details: account holder name, bank name, account number, and branch code — used only for payouts.</li>
            <li>View data: an anonymous device key stored in your browser, used to count unique views once per 24 hours.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-bold">3. How we use your information</h2>
          <p className="mt-2 leading-7">
            We use your information to run the platform, count monetized views, calculate earnings, process payouts,
            and prevent fraud. We do not sell your personal information.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-bold">4. View counting and fraud prevention</h2>
          <p className="mt-2 leading-7">
            To keep view counts fair, Loop records one view per device or account per video every 24 hours. A
            monetized view requires at least 5 seconds of active playback with the browser tab visible. Creators
            watching their own videos never earn views or ad impressions.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-bold">5. Data storage</h2>
          <p className="mt-2 leading-7">
            Your account and video data are stored securely in our database. Video files are stored on Cloudflare R2
            storage. Bank details are stored with your profile and used only for processing payouts.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-bold">6. Your rights</h2>
          <p className="mt-2 leading-7">
            You can update your profile and bank details at any time from your dashboard. You may delete your account
            by contacting us, which will remove your personal information.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-bold">7. Contact</h2>
          <p className="mt-2 leading-7">
            For privacy questions, contact Loop Media through the platform.
          </p>
        </section>
      </div>
    </main>
  );
}
