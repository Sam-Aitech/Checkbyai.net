import { useEffect, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { Check, X, Shield, Zap, Clock, LogIn, CreditCard, Infinity, UserCheck, Bell, ArrowRight, FileCheck, Building2, Mail } from 'lucide-react';
import { motion } from 'framer-motion';
import { useScrollReveal, spring, fadeUp, tapScale } from '@/lib/animations';
import { useToast } from '@/hooks/use-toast';
import { apiRequest, getQueryFn } from '@/lib/queryClient';
import { unwrapApiEnvelope } from '@/lib/apiEnvelope';
import SEOHead from '@/components/SEOHead';
import { buildCosPricingSchema } from '@shared/pricingSchemas';
import PageLayout from '@/components/PageLayout';
import ArchitecturalHeroHeader from '@/components/layout/ArchitecturalHeroHeader';
import PlanCardShell from '@/components/pricing/PlanCardShell';
import { usePackagePrices } from '@/hooks/usePackagePrices';
import { buildLoginUrl, cosPricingReturnPath, parsePlanParam } from '@/lib/loginRedirect';

interface User {
  id: string;
  email: string;
  role: string;
  credits?: number;
  subscriptionStatus?: string;
}

interface PricingPlan {
  name: string;
  price: string;
  priceValue: number;
  period?: string;
  description: string;
  features: string[];
  notIncluded?: string[];
  popular?: boolean;
  packageType: 'cos_check_single' | 'starter' | 'pro' | 'cos_daily' | 'enterprise';
  credits?: number;
  icon: typeof CreditCard;
  bundleBadge?: string;
  contactSales?: boolean;
}

const plans: PricingPlan[] = [
  {
    name: 'CoS Check (single)',
    price: '£4.99',
    priceValue: 499,
    description: 'Pay only for the document check you need, no subscription. CoS credits only — does not include sponsor monitoring.',
    packageType: 'cos_check_single',
    credits: 1,
    icon: FileCheck,
    features: [
      '1 verification credit',
      'Clear result: Genuine or Fake',
      'Result is shown once on screen and emailed to you',
      'Unclear documents are checked with the company by our team',
    ],
  },
  {
    name: 'CoS Credits — Starter (50 checks)',
    price: '£24.99',
    priceValue: 2499,
    description: '50 verification credits for occasional use. One-time purchase. CoS credits only — does not include sponsor monitoring.',
    packageType: 'starter',
    credits: 50,
    icon: CreditCard,
    features: [
      '50 verification credits',
      'Clear result: Genuine or Fake',
      'Unclear documents are checked with the company by our team',
      'Credits expire 24 hours after payment',
    ],
    notIncluded: [
      'Sponsor licence monitoring',
    ],
  },
  {
    name: 'CoS Credits — Pro (100 checks)',
    price: '£39.99',
    priceValue: 3999,
    description: '100 verification credits, best value. One-time purchase. CoS credits only — does not include sponsor monitoring.',
    packageType: 'pro',
    credits: 100,
    popular: true,
    icon: Zap,
    features: [
      '100 verification credits',
      'Clear result: Genuine or Fake',
      'Unclear documents are checked with the company by our team',
      'Credits expire 24 hours after payment',
      'Priority support',
    ],
    notIncluded: [
      'Sponsor licence monitoring',
    ],
  },
  {
    name: 'CoS Daily Credits Monthly',
    price: '£99.99',
    priceValue: 9999,
    period: '/month',
    description: '10 CoS credits each UTC day for 30 days. Auto-renews monthly. CoS verification only.',
    packageType: 'cos_daily',
    icon: Clock,
    features: [
      '10 CoS verification credits per UTC day for 30 days',
      'Unused daily credits expire at 00:00 UTC; no rollover',
      'Clear result: Genuine or Fake',
      'Unclear documents are reviewed by our team',
      'Monthly subscription, auto-renews; cancel anytime via Account → Manage Billing',
    ],
    notIncluded: ['Sponsor licence monitoring or watchlist'],
  },
  {
    name: 'Enterprise',
    price: 'Contact Sales',
    priceValue: 0,
    description: 'For HR teams, recruitment agencies and immigration law firms managing multiple sponsored employees. API access is in limited pilot — request access via sales; approval required.',
    packageType: 'enterprise',
    icon: Building2,
    contactSales: true,
    features: [
      'Unlimited CoS checks and company watches',
      'CSV upload + API access (limited pilot — approval required)',
      'Weekly reports and webhooks',
      'Dedicated support',
    ],
  },
];

function getPricingCardButtonContent(plan: PricingPlan, loading: string | null, isLoggedIn: boolean, available: boolean) {
  if (loading === plan.packageType) {
    return (
      <span className="flex items-center justify-center gap-2">
        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-background"></div>
        Processing...
      </span>
    );
  }
  if (plan.contactSales) {
    return <span className="flex items-center justify-center gap-2"><Mail className="w-4 h-4" />Contact Sales</span>;
  }
  if (!isLoggedIn) {
    return (
      <span className="flex items-center justify-center gap-2">
        <LogIn className="w-4 h-4" />
        Login to Purchase
      </span>
    );
  }
  if (!available) return 'Coming soon';
  return `Get ${plan.name}`;
}

function PricingCard({ plan, index, isLoggedIn, loading, onSelect, available, highlighted }: Readonly<{
  plan: PricingPlan;
  index: number;
  isLoggedIn: boolean;
  loading: string | null;
  onSelect: (plan: PricingPlan) => void;
  available: boolean;
  /** The plan the buyer chose before signing in; marked so they can pick up where they left off. */
  highlighted?: boolean;
}>) {
  return (
    <PlanCardShell
      index={index}
      dataPlan={plan.packageType}
      highlighted={highlighted}
      name={plan.name}
      description={plan.description}
      price={plan.price}
      periodLabel={plan.contactSales ? '' : plan.period || ' one-time'}
      features={plan.features}
      notIncluded={plan.notIncluded}
      icon={plan.icon}
      popular={plan.popular}
      popularLabel="Best value"
      extra={
        plan.bundleBadge && (
          <div className="mt-4 rounded-lg border border-success/30 bg-success/10 p-3">
            <div className="flex items-start gap-2 text-sm font-medium text-success">
              <Bell className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{plan.bundleBadge}</span>
            </div>
          </div>
        )
      }
    >
      <motion.button
        {...tapScale}
        className="w-full rounded-lg bg-primary px-4 py-3 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50"
        onClick={() => onSelect(plan)}
        disabled={loading === plan.packageType || (!plan.contactSales && isLoggedIn && !available)}
        aria-disabled={loading !== null || (!plan.contactSales && !available)}
        aria-label={!available && !plan.contactSales ? `${plan.name} — not open for checkout yet` : `Get ${plan.name}`}
        title={!available && !plan.contactSales ? "Not open for checkout yet — please check back shortly" : undefined}
      >
        {getPricingCardButtonContent(plan, loading, isLoggedIn, available)}
      </motion.button>
      <div aria-live="polite" className="sr-only">{loading ? `Creating secure Stripe session for ${loading}…` : ''}</div>
    </PlanCardShell>
  );
}

export default function CosPricing() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [loading, setLoading] = useState<string | null>(null);

  const { data: user, isLoading: isLoadingUser } = useQuery<User | null>({
    queryKey: ['/api/auth/user'],
    queryFn: getQueryFn({ on401: 'returnNull' }),
    retry: false,
  });

  const { data: creditsData } = useQuery<{
    credits: number;
    subscriptionStatus: string;
    isUnlimited: boolean;
    cosDailyCreditsRemaining?: number;
    cosDailyPlanValidThrough?: string | null;
  }>({
    queryKey: ['/api/credits'],
    queryFn: getQueryFn({ on401: 'returnNull' }),
    enabled: !!user,
  });

  const isLoggedIn = !!user?.id;
  const { getPriceId } = usePackagePrices();

  // ?plan=<type> comes from the return trip after login (or a shared link). Only a known plan counts.
  const chosenPlan = parsePlanParam(useSearch());
  useEffect(() => {
    if (!chosenPlan) return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document
      .querySelector(`[data-plan="${chosenPlan}"]`)
      ?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  }, [chosenPlan]);

  const handleSelectPlan = async (plan: PricingPlan) => {
    if (plan.contactSales) {
      window.location.href = 'mailto:support@checkbyai.net?subject=Enterprise%20Plan%20Enquiry';
      return;
    }

    if (!isLoggedIn) {
      toast({
        title: 'Login Required',
        description: 'Please log in or create an account to purchase this package.',
      });
      // Come back to this plan after signing in, not to another product's page.
      setLocation(buildLoginUrl(cosPricingReturnPath(plan.packageType)));
      return;
    }

    setLoading(plan.packageType);

    const priceId = getPriceId(plan.packageType);
    if (!priceId) {
      toast({
        title: 'Not available yet',
        description: 'This plan is not open for checkout yet. Please check back shortly.',
        variant: 'destructive',
      });
      setLoading(null);
      return;
    }

    try {
      const res = await apiRequest('POST', '/api/checkout/credits', {
        priceId,
        packageType: plan.packageType,
      });
      const envelope = await res.json();
      const { url } = unwrapApiEnvelope<{ url: string }>(envelope);
      window.location.href = url;
    } catch (error: any) {
      toast({
        title: 'Error',
        description: error.message || 'Failed to start checkout. Please try again.',
        variant: 'destructive',
      });
      setLoading(null);
    }
  };

  const whyReveal = useScrollReveal();

  return (
    <PageLayout darkNav>
      <SEOHead
        title="CoS Fraud-Risk Check | Technical Document Analysis | CheckByAI"
        description="Worried your Certificate of Sponsorship might be fake? Get technical risk analysis of your document — hidden metadata, formatting and reference-pattern signals. Not a genuineness verdict; only the Home Office decides."
        canonicalUrl="https://checkbyai.net/cos-pricing"
        ogTitle="Check Your CoS for Fraud-Risk Signals | Technical Analysis"
        ogDescription="Upload your CoS for a technical risk check — metadata, formatting and reference-pattern signals for human review, not a visa decision."
        keywords="CoS verification pricing, certificate of sponsorship check cost, fake CoS detection, UK visa document verification"
        breadcrumbs={[
          { name: "Home", url: "https://checkbyai.net/" },
          { name: "CoS Verification Pricing", url: "https://checkbyai.net/cos-pricing" }
        ]}
        structuredData={buildCosPricingSchema(plans)}
      />

      <ArchitecturalHeroHeader
        plate="s4"
        align="center"
        headingRole="type-display"
        title="CoS Verification Plans"
        lead="Starter and Pro credits expire 24 hours after payment. Monthly-plan credits reset at 00:00 UTC and do not roll over. CoS Daily Credits auto-renews monthly. Independent document checks — not affiliated with the Home Office/UKVI, not legal advice."
      >
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Link
            href="/pricing"
            className="inline-flex min-h-11 items-center rounded-lg border border-surface-inverse-border bg-surface-inverse/80 px-4 py-2 text-xs font-semibold text-surface-inverse-muted transition-colors hover:text-surface-inverse-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
          >
            Sponsor Licence Alerts
          </Link>
          <span className="inline-flex min-h-11 items-center rounded-lg border border-surface-inverse-accent bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground">
            CoS Document Credits
          </span>
        </div>

        {!isLoadingUser && !isLoggedIn && (
          <div className="mt-5 flex justify-center">
            <div className="inline-flex flex-wrap items-center justify-center gap-2 rounded-lg border border-surface-inverse-border bg-surface-inverse/90 px-5 py-2.5 text-sm text-surface-inverse-foreground">
              <LogIn className="w-4 h-4 text-surface-inverse-accent" aria-hidden="true" />
              <span>
                Please{" "}
                <button
                  type="button"
                  onClick={() => setLocation(buildLoginUrl(cosPricingReturnPath()))}
                  className="font-semibold text-surface-inverse-accent underline underline-offset-4 hover:text-surface-inverse-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
                >
                  log in
                </button>{" "}
                or create an account to purchase verification credits
              </span>
            </div>
          </div>
        )}

        {!isLoadingUser && isLoggedIn && (
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <div className="inline-flex items-center gap-2 rounded-xl border border-surface-inverse-border bg-surface-inverse/85 px-4 py-2 text-sm text-surface-inverse-foreground">
              <Check className="w-4 h-4 text-success" />
              <span>Logged in as <strong>{user?.email}</strong></span>
            </div>
            {creditsData && (
              <div className="inline-flex items-center gap-2 rounded-xl border border-surface-inverse-border bg-surface-inverse/85 px-4 py-2 text-sm text-surface-inverse-foreground">
                <CreditCard className="w-4 h-4 text-surface-inverse-accent" />
                <span>
                  {creditsData.isUnlimited ? (
                    <><Infinity className="w-4 h-4 inline" /> Unlimited verifications</>
                  ) : (
                    <><strong>{creditsData.credits}</strong> credits remaining</>
                  )}
                </span>
              </div>
            )}
            {creditsData?.cosDailyPlanValidThrough && (
              <div className="inline-flex items-center gap-2 rounded-xl border border-surface-inverse-border bg-surface-inverse/85 px-4 py-2 text-sm text-surface-inverse-foreground">
                <Clock className="w-4 h-4 text-surface-inverse-accent" />
                <span>
                  <strong>{creditsData.cosDailyCreditsRemaining ?? 0}/10</strong> daily credits left; plan valid through{' '}
                  {new Date(creditsData.cosDailyPlanValidThrough).toLocaleString('en-GB', {
                    timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short',
                  })} UTC
                </span>
              </div>
            )}
          </div>
        )}
      </ArchitecturalHeroHeader>

      <div className="bg-background">
        <div className="container mx-auto px-4 py-12">

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6 max-w-7xl mx-auto mb-16">
            {plans.map((plan, index) => (
              <PricingCard
                key={plan.packageType}
                plan={plan}
                index={index}
                isLoggedIn={isLoggedIn}
                loading={loading}
                onSelect={handleSelectPlan}
                available={plan.contactSales || !!getPriceId(plan.packageType)}
                highlighted={plan.packageType === chosenPlan}
              />
            ))}
          </div>

          <motion.div
            ref={whyReveal.ref}
            initial={fadeUp.initial}
            animate={whyReveal.inView ? fadeUp.animate : fadeUp.initial}
            transition={spring}
            className="max-w-4xl mx-auto"
          >
            <h2 className="text-2xl editorial-subheading text-center text-foreground mb-8">
              Why Choose Our Verification Service?
            </h2>
            
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6 mb-12">
              <div className="bg-card theme-card p-6 text-center">
                <div className="w-12 h-12 bg-primary/10 rounded-xl flex items-center justify-center mx-auto mb-4">
                  <Shield className="w-6 h-6 text-foreground" />
                </div>
                <h3 className="font-semibold text-foreground mb-2">AI Analysis</h3>
                <p className="text-sm text-muted-foreground">
                  Advanced forensic document analysis
                </p>
              </div>

              <div className="bg-card theme-card p-6 text-center">
                <div className="w-12 h-12 bg-primary/10 rounded-xl flex items-center justify-center mx-auto mb-4">
                  <Zap className="w-6 h-6 text-foreground" />
                </div>
                <h3 className="font-semibold text-foreground mb-2">Fast Results</h3>
                <p className="text-sm text-muted-foreground">
                  Clear results appear in seconds. If a document is unclear, our team checks it and emails you the answer.
                </p>
              </div>

              <div className="bg-card theme-card p-6 text-center">
                <div className="w-12 h-12 bg-primary/10 rounded-xl flex items-center justify-center mx-auto mb-4">
                  <Clock className="w-6 h-6 text-foreground" />
                </div>
                <h3 className="font-semibold text-foreground mb-2">Clear validity</h3>
                <p className="text-sm text-muted-foreground">
                  Pack credits last 24 hours; daily credits reset at 00:00 UTC
                </p>
              </div>

              <div className="bg-card theme-card p-6 text-center">
                <div className="w-12 h-12 bg-primary/10 rounded-xl flex items-center justify-center mx-auto mb-4">
                  <UserCheck className="w-6 h-6 text-foreground" />
                </div>
                <h3 className="font-semibold text-foreground mb-2">Expert Review</h3>
                <p className="text-sm text-muted-foreground">
                  Human experts for complex cases
                </p>
              </div>
            </div>

            <div className="text-center bg-card theme-card p-6 rounded-xl">
              <p className="text-sm text-muted-foreground mb-3">
                Want to monitor your sponsor's licence status?
              </p>
              <button
                onClick={() => setLocation('/pricing')}
                className="inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 rounded"
              >
                View Notification Engine Plans <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </motion.div>

          <div className="mt-12 text-center text-muted-foreground">
            <p className="text-sm">
              New CoS plans include no sponsor monitoring. Existing Unlimited Monthly subscribers keep the benefits they already purchased; Enterprise may include company watches.{' '}
              <button onClick={() => setLocation('/pricing')} className="underline font-semibold hover:no-underline text-primary">Compare Sponsor Alert plans</button>
            </p>
            <p className="text-sm mt-2">
              CoS Daily Credits costs £99.99/month and auto-renews; cancel anytime in Account → Manage Billing (Stripe portal). Invoices by email. Prices include VAT where applicable.
            </p>
            <p className="text-sm mt-2">
              Questions? Contact us at{' '}
              <a href="mailto:support@checkbyai.net" className="text-foreground underline hover:no-underline">
                support@checkbyai.net
              </a>
            </p>
          </div>
        </div>
      </div>
    </PageLayout>
  );
}
