import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearch } from "wouter";
import PageLayout from "@/components/PageLayout";
import SEOHead from "@/components/SEOHead";
import InlineEmailCheckout from "@/components/InlineEmailCheckout";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, getQueryFn } from "@/lib/queryClient";
import { unwrapApiEnvelope } from "@/lib/apiEnvelope";
import { usePackagePrices } from "@/hooks/usePackagePrices";
import { isFunnelLocation, trackFunnel, type BillingCycle } from "@/lib/funnelAnalytics";

const PLANS: Record<BillingCycle, { packageType: string; price: string; period: string }> = {
  yearly: { packageType: "alert_pass_yearly", price: "£29.99", period: "/year" },
  monthly: { packageType: "alert_pass_monthly", price: "£4.99", period: "/month" },
};

/** Straight-to-checkout page for every upgrade link. Yearly is preselected. */
export default function AlertPassCheckout() {
  const params = new URLSearchParams(useSearch());
  const company = params.get("company") || "";
  const fromParam = params.get("from");
  const [cycle, setCycle] = useState<BillingCycle>(params.get("billing") === "monthly" ? "monthly" : "yearly");
  const [capturing, setCapturing] = useState(false);
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();
  const { getPriceId } = usePackagePrices();
  const { data: user } = useQuery<{ id?: string } | null>({
    queryKey: ["/api/auth/user"], queryFn: getQueryFn({ on401: "returnNull" }), retry: false,
  });

  useEffect(() => {
    trackFunnel("upgrade_clicked", {
      location: isFunnelLocation(fromParam) ? fromParam : "pricing_page",
      billing_cycle: params.get("billing") === "monthly" ? "monthly" : "yearly",
    });
    // Fire once per page view.
  }, []);

  const plan = PLANS[cycle];
  const priceId = getPriceId(plan.packageType);

  async function startCheckout() {
    if (!priceId) {
      toast({ title: "Not available yet", description: "Alert Pass is not open for checkout yet. Please check back shortly.", variant: "destructive" });
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest("POST", "/api/checkout/credits", {
        priceId, packageType: plan.packageType, ...(company ? { companyName: company } : {}),
      });
      const { url } = unwrapApiEnvelope<{ url: string }>(await res.json());
      window.location.href = url;
    } catch (error) {
      toast({ title: "Error", description: error instanceof Error ? error.message : "Failed to start checkout.", variant: "destructive" });
      setLoading(false);
    }
  }

  return (
    <PageLayout>
      <SEOHead title="Alert Pass | CheckByAI" description="Next-morning email and WhatsApp alerts for up to 3 employers. £29.99/year or £4.99/month." canonicalUrl="https://checkbyai.net/alert-pass/checkout" />
      <div className="container mx-auto px-4 py-12 max-w-lg">
        <h1 className="type-h1 mb-2">Alert Pass</h1>
        <p className="text-muted-foreground mb-6">
          Next-morning email and WhatsApp alerts{company ? <> for <strong>{company}</strong> and</> : " for"} up to 3 employers. Alerts go out the morning after our nightly register check.
        </p>
        <div role="group" aria-label="Billing period" className="inline-flex gap-1 bg-muted rounded-lg p-1 mb-4">
          {(["yearly", "monthly"] as const).map((c) => (
            <button key={c} type="button" aria-pressed={cycle === c} data-testid={`alert-pass-cycle-${c}`}
              onClick={() => setCycle(c)}
              className={`px-5 py-2 text-sm font-semibold rounded-md ${cycle === c ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>
              {c === "yearly" ? "Yearly" : "Monthly"}
            </button>
          ))}
        </div>
        <div className="border rounded-xl p-6 mb-4">
          <p className="text-3xl font-bold">{plan.price}<span className="text-base font-normal text-muted-foreground">{plan.period}</span></p>
          {cycle === "yearly" && <p className="text-sm text-primary font-semibold mt-1">Save £29.89 a year compared with paying monthly</p>}
          <ul className="text-sm mt-3 space-y-1 list-disc pl-5">
            <li>Up to 3 employers</li>
            <li>Email and WhatsApp alerts</li>
            <li>Auto-renews; cancel anytime in Account</li>
          </ul>
        </div>
        {!user?.id && capturing ? (
          <InlineEmailCheckout onVerified={() => { setCapturing(false); void startCheckout(); }} onCancel={() => setCapturing(false)} />
        ) : (
          <Button className="w-full" disabled={loading} data-testid="alert-pass-continue"
            onClick={() => (user?.id ? void startCheckout() : setCapturing(true))}>
            {loading ? "Processing…" : "Continue to secure checkout"}
          </Button>
        )}
        <p className="text-xs text-muted-foreground mt-4">
          CheckByAI is independent of the Home Office. Alerts are not instant: they follow our nightly check of the public register.
        </p>
      </div>
    </PageLayout>
  );
}
