import { useState, useEffect, useRef } from 'react';
import { useLocation, useSearch } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { Check, X, Shield, Zap, Bell, Eye, MessageSquare, ArrowRight } from 'lucide-react';
import { motion } from 'framer-motion';
import { useScrollReveal, spring, fadeUp, tapScale } from '@/lib/animations';
import { useToast } from '@/hooks/use-toast';
import { apiRequest, getQueryFn, queryClient } from '@/lib/queryClient';
import { unwrapApiEnvelope } from '@/lib/apiEnvelope';
import SEOHead from '@/components/SEOHead';
import { buildAlertPricingSchema } from '@shared/pricingSchemas';
import PageLayout from '@/components/PageLayout';
import PlanCardShell from '@/components/pricing/PlanCardShell';
import PlanComparison from '@/components/pricing/PlanComparison';
import { usePackagePrices } from '@/hooks/usePackagePrices';
import InlineEmailCheckout from '@/components/InlineEmailCheckout';
import { trackFunnel } from '@/lib/funnelAnalytics';
import { ALERT_PLANS_ANNUAL, ALERT_PLANS_MONTHLY, type AlertPlanData } from '@/lib/alertPlans';

interface User {
  id: string;
  email: string;
  role: string;
  credits?: number;
  subscriptionStatus?: string;
}

interface PlanCardData {
  name: string;
  price: string;
  period: string;
  description: string;
  packageType: string;
  popular?: boolean;
  features: string[];
  notIncluded?: string[];
  icon: typeof Bell;
}

interface NotificationPlan extends PlanCardData {
  packageType: 'notification_pro';
}

interface AnnualPlan extends PlanCardData {
  packageType: 'alert_pass_yearly' | 'alert_pass_monthly';
}

// Plan data lives in lib/alertPlans.ts so the home page and FAQ read the same prices. Only the icon
// is chosen here.
const PLAN_ICONS: Record<AlertPlanData['packageType'], typeof Bell> = {
  alert_pass_yearly: Bell,
  alert_pass_monthly: Bell,
  notification_pro: Zap,
};

const annualPlans = ALERT_PLANS_ANNUAL.map((plan) => ({ ...plan, icon: PLAN_ICONS[plan.packageType] })) as AnnualPlan[];
const notificationPlans = ALERT_PLANS_MONTHLY.map((plan) => ({ ...plan, icon: PLAN_ICONS[plan.packageType] })) as unknown as Array<NotificationPlan | AnnualPlan>;

function PlanCtaContent({ plan, loading, available }: Readonly<{ plan: PlanCardData; loading: string | null; available: boolean }>) {
  if (loading === plan.packageType) {
    return (
      <span className="flex items-center justify-center gap-2" role="status" aria-live="polite">
        <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-background"></div>
        Processing...
      </span>
    );
  }
  if (!available) {
    return 'Coming soon';
  }
  return `Get ${plan.name}`;
}

function PlanCard<T extends PlanCardData>({ plan, index, isLoggedIn, loading, onSelect, highlighted, available = true }: Readonly<{
  plan: T;
  index: number;
  isLoggedIn: boolean;
  loading: string | null;
  onSelect: (plan: T, skipLoginCheck?: boolean) => void;
  highlighted?: boolean;
  available?: boolean;
}>) {
  const [capturing, setCapturing] = useState(false);

  return (
    <PlanCardShell
      index={index}
      name={plan.name}
      description={plan.description}
      price={plan.price}
      periodLabel={plan.period}
      features={plan.features}
      notIncluded={plan.notIncluded}
      icon={plan.icon}
      popular={plan.popular}
      highlighted={highlighted}
    >
      {!isLoggedIn && capturing ? (
        <InlineEmailCheckout
          onVerified={() => { setCapturing(false); onSelect(plan, true); }}
          onCancel={() => setCapturing(false)}
        />
      ) : (
        <motion.button
          {...tapScale}
          className="w-full min-h-12 rounded-lg bg-primary px-4 py-3 text-center font-semibold leading-tight text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50 whitespace-normal"
          onClick={() => (isLoggedIn ? onSelect(plan) : setCapturing(true))}
          disabled={loading === plan.packageType || !available}
          aria-disabled={loading !== null || !available}
          aria-label={!available ? `${plan.name} — not open for checkout yet` : `Get ${plan.name}`}
          title={!available ? "Not open for checkout yet — please check back shortly" : undefined}
          data-testid="pricing-plan-cta"
        >
          <PlanCtaContent plan={plan} loading={loading} available={available} />
        </motion.button>
      )}
      <div aria-live="polite" className="sr-only">{loading ? `Creating secure Stripe session for ${loading}…` : ''}</div>
    </PlanCardShell>
  );
}

export default function Pricing() {
  const [, setLocation] = useLocation();
  const search = useSearch();
  const params = new URLSearchParams(search);
  const companyParam = params.get('company') || '';
  const planParam = params.get('plan') || '';   // 'starter' | 'pro'
  const { toast } = useToast();
  const [loading, setLoading] = useState<string | null>(null);
  const planCardsRef = useRef<HTMLDivElement>(null);
  const { getPriceId } = usePackagePrices();
  const billingParam = params.get('billing');
  const [cadence, setCadence] = useState<'annual' | 'monthly'>((billingParam === 'monthly' || billingParam === 'annual' ? billingParam : 'annual'));

  // Mirror cadence in ?billing= so the view is shareable and survives
  // back-navigation. replaceState (not router nav) avoids replaying the page
  // transition, which is keyed on location.
  const handleCadenceChange = (next: 'annual' | 'monthly') => {
    setCadence(next);
    const url = new URL(window.location.href);
    url.searchParams.set('billing', next);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  };

  // Scroll to the plan cards when arriving from the landing page with ?plan=
  useEffect(() => {
    if (!planParam) return;
    const timer = setTimeout(() => {
      planCardsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 400);
    return () => clearTimeout(timer);
  }, [planParam]);

  const { data: user, isLoading: isLoadingUser } = useQuery<User | null>({
    queryKey: ['/api/auth/user'],
    queryFn: getQueryFn({ on401: 'returnNull' }),
    retry: false,
  });

  const isLoggedIn = !!user?.id;

  const paymentLinks: Record<string, string> = {
    notification_pro: 'https://buy.stripe.com/aFa00kflwd8h4CYcEreZ205',
  };

  const handleSelectNotification = async (plan: NotificationPlan, skipLoginCheck = false) => {
    if (!isLoggedIn && !skipLoginCheck) {
      toast({
        title: 'Login Required',
        description: 'Please log in or create an account to subscribe.',
      });
      setLocation('/login');
      return;
    }

    setLoading(plan.packageType);

    const link = paymentLinks[plan.packageType];
    if (!link) {
      toast({
        title: 'Error',
        description: 'Plan not available. Please try again later.',
        variant: 'destructive',
      });
      setLoading(null);
      return;
    }

    try {
      const res = await apiRequest('POST', '/api/checkout/sign', {
        packageType: plan.packageType,
        ...(companyParam ? { companyName: companyParam } : {}),
      });
      const envelope = await res.json();
      const { clientReferenceId } = unwrapApiEnvelope<{ clientReferenceId: string }>(envelope);
      const freshUser = queryClient.getQueryData<User>(['/api/auth/user']);
      const url = `${link}?client_reference_id=${encodeURIComponent(clientReferenceId)}&prefilled_email=${encodeURIComponent(freshUser?.email || user?.email || '')}`;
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

  const handleSelectAnnual = async (plan: AnnualPlan, skipLoginCheck = false) => {
    if (!isLoggedIn && !skipLoginCheck) {
      toast({ title: 'Login Required', description: 'Please log in or create an account to subscribe.' });
      setLocation('/login');
      return;
    }
    const priceId = getPriceId(plan.packageType);
    trackFunnel('upgrade_clicked', { location: 'pricing_page', billing_cycle: plan.packageType === 'alert_pass_monthly' ? 'monthly' : 'yearly' });
    if (!priceId) {
      toast({ title: 'Not available yet', description: 'This plan is not open for checkout yet. Please check back shortly.', variant: 'destructive' });
      return;
    }
    setLoading(plan.packageType);
    try {
      const res = await apiRequest('POST', '/api/checkout/credits', {
        priceId,
        packageType: plan.packageType,
        ...(companyParam ? { companyName: companyParam } : {}),
      });
      const envelope = await res.json();
      const { url } = unwrapApiEnvelope<{ url: string }>(envelope);
      window.location.href = url;
    } catch (error: any) {
      toast({ title: 'Error', description: error.message || 'Failed to start checkout. Please try again.', variant: 'destructive' });
      setLoading(null);
    }
  };

  const headerReveal = useScrollReveal();
  const whyReveal = useScrollReveal();

  return (
    <PageLayout>
      <SEOHead
        title="Protect Your Visa | Sponsor Licence Alerts from £29.99/year | CheckByAI"
        description="Never be blindsided by a sponsor licence revocation. Get next-morning WhatsApp and email alerts. Alert Pass £29.99/year or £4.99/month (3 employers), Alert Pass Pro £49.99/mo (5 companies, SMS + twice-daily alerts). Free weekly Friday summary also available."
        canonicalUrl="https://checkbyai.net/pricing"
        ogTitle="Protect Your Visa | Sponsor Alerts from £29.99/year"
        ogDescription="Get alerted when your employer's sponsor licence changes. Don't risk your visa status."
        keywords="sponsor licence alerts pricing, UK visa monitoring subscription, sponsor revocation alert plans, WhatsApp sponsor alerts"
        breadcrumbs={[
          { name: "Home", url: "https://checkbyai.net/" },
          { name: "Pricing", url: "https://checkbyai.net/pricing" }
        ]}
        structuredData={buildAlertPricingSchema([...annualPlans, ...notificationPlans])}
      />
      
      <div className="bg-background">
        <div className="container mx-auto px-4 py-12">
          <motion.div
            ref={headerReveal.ref}
            initial={fadeUp.initial}
            animate={headerReveal.inView ? fadeUp.animate : fadeUp.initial}
            transition={spring}
            className="text-center mb-12"
          >
            <span className="editorial-caption text-muted-foreground mb-4 inline-block">
              Sponsor Licence Alerts
            </span>
            {companyParam ? (
              <>
                <h1 className="type-h1 text-foreground mb-4 break-words">
                  Start monitoring{' '}
                  <span className="text-primary">{companyParam}</span>
                </h1>
                <p className="type-lead text-muted-foreground max-w-2xl mx-auto">
                  Choose a plan to get alerted when{' '}
                  <strong className="text-foreground">{companyParam}</strong>'s
                  sponsor licence status changes.
                </p>
              </>
            ) : (
              <>
                <h1 className="type-display text-foreground mb-4">
                  Protect Your Visa
                </h1>
                <p className="type-lead text-muted-foreground max-w-2xl mx-auto">
                  Get a next-morning or twice-daily alert when your sponsor's licence status changes. Independent monitoring of the public Home Office register — not affiliated with the Home Office/UKVI. Alerts are digests, not legal advice.
                </p>
              </>
            )}
            
            {!isLoadingUser && isLoggedIn && (
              <div className="mt-6 inline-flex items-center gap-2 bg-muted text-foreground border border-border rounded-xl px-4 py-2">
                <Check className="w-4 h-4" />
                <span>Logged in as <strong>{user?.email}</strong></span>
              </div>
            )}
          </motion.div>

          <div className="max-w-3xl mx-auto mb-8">
            <div className="flex justify-center mb-8">
              <div role="group" aria-label="Billing period" className="inline-flex items-center gap-1 bg-muted rounded-lg p-1">
                <button
                  type="button"
                  onClick={() => handleCadenceChange('annual')}
                  aria-pressed={cadence === 'annual'}
                  data-testid="cadence-toggle-annual"
                  className={`px-5 py-2 text-sm font-semibold rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                    cadence === 'annual' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Annual
                </button>
                <button
                  type="button"
                  onClick={() => handleCadenceChange('monthly')}
                  aria-pressed={cadence === 'monthly'}
                  data-testid="cadence-toggle-monthly"
                  className={`px-5 py-2 text-sm font-semibold rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                    cadence === 'monthly' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Monthly
                </button>
              </div>
            </div>

            {/* No-JS HTML includes both cadences from the same plan cards. */}
            {(cadence === 'annual' || import.meta.env.SSR) && (
              <div ref={planCardsRef} className="grid md:grid-cols-2 gap-6">
                {annualPlans.map((plan, index) => (
                  <PlanCard
                    key={plan.packageType}
                    plan={plan}
                    index={index}
                    isLoggedIn={isLoggedIn}
                    loading={loading}
                    onSelect={handleSelectAnnual}
                    available={!!getPriceId(plan.packageType)}
                  />
                ))}
              </div>
            )}
            {(cadence === 'monthly' || import.meta.env.SSR) && (
              <div ref={planCardsRef} className="grid md:grid-cols-2 gap-6">
                {notificationPlans.map((plan, index) => (
                  <PlanCard
                    key={plan.packageType}
                    plan={plan}
                    index={index}
                    isLoggedIn={isLoggedIn}
                    loading={loading}
                    onSelect={(p, skip) => (p.packageType === 'notification_pro' ? handleSelectNotification(p as NotificationPlan, skip) : handleSelectAnnual(p as AnnualPlan, skip))}
                    highlighted={!!planParam && plan.packageType === `notification_${planParam}`}
                    available={plan.packageType === 'notification_pro' || !!getPriceId(plan.packageType)}
                  />
                ))}
              </div>
            )}

            <div role="note" aria-label="Plan comparison note" className="mt-4 p-4 bg-muted/60 border border-border rounded-xl">
              <p className="text-center text-sm text-foreground font-medium">
                {cadence === 'annual'
                  ? 'Yearly: £29.99, auto-renews, cancel anytime in Account → Manage Billing. Saves £29.89 a year compared with monthly. Alert Pass = 3 employers.'
                  : 'Monthly: Alert Pass £4.99/mo = 3 employers · Alert Pass Pro £49.99/mo = 5 companies. Auto-renews, cancel anytime in Account → Manage Billing (Stripe portal).'}
              </p>
              <p className="text-center text-xs text-muted-foreground mt-2">
                {cadence === 'annual'
                  ? 'Alerts go out the morning after our nightly register check. Not instant.'
                  : 'Monitoring continues to end of billing period after cancel. Invoices by email. Prices include VAT where applicable. Yearly is the better value.'}
              </p>
            </div>
            <p className="text-center text-xs text-muted-foreground mt-3">
              Sponsor Alerts only — except Pro Monthly includes 5 CoS verification checks/month. Alert Pass includes no document credits. Need more document checks?{' '}
              <button onClick={() => setLocation('/cos-pricing')} className="underline font-semibold hover:no-underline text-primary">View CoS Verification Plans</button>
            </p>
          </div>

          <motion.div
            ref={whyReveal.ref}
            initial={fadeUp.initial}
            animate={whyReveal.inView ? fadeUp.animate : fadeUp.initial}
            transition={spring}
            className="max-w-4xl mx-auto"
          >
            <h2 className="type-h2 mb-6 text-center text-foreground">Compare the plans</h2>
            <div className="mb-12">
              <PlanComparison plans={cadence === 'annual' ? ALERT_PLANS_ANNUAL : ALERT_PLANS_MONTHLY} />
            </div>

            <div className="text-center bg-card theme-card p-6 rounded-xl">
              <p className="text-sm text-muted-foreground mb-3">
                Need to verify a Certificate of Sponsorship document?
              </p>
              <button
                onClick={() => setLocation('/cos-pricing')}
                className="inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 rounded"
              >
                View CoS Verification Plans <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </motion.div>

          <div className="mt-12 text-center text-muted-foreground">
            <p className="text-sm">
              {cadence === 'annual'
                ? 'Yearly Alert Pass renews each year. Cancel in Account → Manage Billing (Stripe portal).'
                : 'Monthly subscriptions renew each month. Cancel in Account → Manage Billing (Stripe portal). Invoices by email.'}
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
