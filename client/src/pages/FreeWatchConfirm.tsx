import { useEffect, useState } from "react";
import { Link, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import PageLayout from "@/components/PageLayout";
import SEOHead from "@/components/SEOHead";
import { Button } from "@/components/ui/button";
import { trackFunnel } from "@/lib/funnelAnalytics";

export default function FreeWatchConfirm() {
  const token = new URLSearchParams(useSearch()).get("token") || "";
  const queryClient = useQueryClient();
  const [state, setState] = useState<"working" | "done" | "error">("working");
  const [company, setCompany] = useState("");
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/free-watch/confirm", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.message);
        const data = body.data ?? body;
        if (cancelled) return;
        setCompany(data.organisationName);
        setState("done");
        trackFunnel("free_watch_confirmed");
        void queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });
      } catch {
        if (!cancelled) setState("error");
      }
    })();
    return () => { cancelled = true; };
  }, [token, queryClient]);

  return (
    <PageLayout>
      <SEOHead title="Confirm your weekly summary | CheckByAI" description="Confirm your free weekly Friday summary." canonicalUrl="https://checkbyai.net/watch/confirm" />
      <div className="container mx-auto px-4 py-12 max-w-lg">
        {state === "working" && <p role="status">Confirming…</p>}
        {state === "error" && (
          <div role="alert">
            <h1 className="type-h1 mb-2">Link not valid</h1>
            <p className="text-muted-foreground">This confirmation link is invalid, already used or has expired. Request a new one from the sponsor page.</p>
          </div>
        )}
        {state === "done" && (
          <div>
            <h1 className="type-h1 mb-2">Your Friday summary is active</h1>
            <p className="text-muted-foreground mb-6">You will get a weekly email about {company}.</p>
            {!dismissed && (
              <div className="border rounded-xl p-5" data-testid="upgrade-offer">
                <p className="mb-4">Your Friday summary is active. Free summaries can be up to 7 days behind. Get next-morning email and WhatsApp alerts for £29.99/year.</p>
                <div className="flex gap-3 flex-wrap">
                  <Link href={`/alert-pass/checkout?from=confirmation_screen&billing=yearly&company=${encodeURIComponent(company)}`}>
                    <Button data-testid="upgrade-offer-cta">Get Alert Pass – £29.99/year</Button>
                  </Link>
                  <Button variant="ghost" onClick={() => setDismissed(true)} data-testid="upgrade-offer-dismiss">No thanks</Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </PageLayout>
  );
}
