import { useState, useRef, useEffect } from "react";
import { useLocation, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { Loader2, Mail, ArrowLeft, CheckCircle, AlertCircle } from "lucide-react";
import PageLayout from "@/components/PageLayout";
import SEOHead from "@/components/SEOHead";
import { motion, AnimatePresence } from "framer-motion";
import { queryClient, getQueryFn } from "@/lib/queryClient";
import { isPaidTier } from "@shared/planTiers";
import { safeRedirectPath } from "@shared/safeRedirect";
import BrandLogo from "@/components/BrandLogo";
import GoogleLoginButton from "@/components/GoogleLoginButton";
import { Turnstile } from "@marsidev/react-turnstile";

const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;

const fadeUp = {
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -16 },
  transition: { type: "spring" as const, stiffness: 100, damping: 15 },
};

// ─── Premium 6-digit OTP input component ─────────────────────────────────────
function OTPBoxes({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const inputsRef = useRef<(HTMLInputElement | null)[]>([]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, idx: number) => {
    if (e.key === 'Backspace') {
      if (value[idx]) {
        const next = value.split('');
        next[idx] = '';
        onChange(next.join(''));
      } else if (idx > 0) {
        inputsRef.current[idx - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      inputsRef.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowRight' && idx < 5) {
      inputsRef.current[idx + 1]?.focus();
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>, idx: number) => {
    const digit = e.target.value.replace(/\D/g, '').slice(-1);
    const chars = (value + '      ').split('').slice(0, 6);
    chars[idx] = digit;
    const newVal = chars.join('').trimEnd().slice(0, 6);
    onChange(newVal);
    if (digit && idx < 5) {
      setTimeout(() => inputsRef.current[idx + 1]?.focus(), 0);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    onChange(pasted);
    const focusIdx = Math.min(pasted.length, 5);
    setTimeout(() => inputsRef.current[focusIdx]?.focus(), 0);
  };

  return (
    <div className="flex gap-2 sm:gap-3 justify-center" data-testid="input-otp">
      {Array.from({ length: 6 }, (_, idx) => (
        <input
          key={idx}
          id={`otp-${idx}`}
          ref={(el) => { inputsRef.current[idx] = el; }}
          type="text"
          inputMode="numeric"
          maxLength={1}
          value={value[idx] || ''}
          onChange={(e) => handleChange(e, idx)}
          onKeyDown={(e) => handleKeyDown(e, idx)}
          onPaste={idx === 0 ? handlePaste : undefined}
          onFocus={(e) => e.target.select()}
          className="otp-box"
          placeholder="·"
          autoComplete={idx === 0 ? 'one-time-code' : 'off'}
          aria-label={`OTP digit ${idx + 1}`}
        />
      ))}
    </div>
  );
}

export default function LoginPage() {
  const [, setLocation] = useLocation();
  const search = useSearch();
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [step, setStep] = useState<"email" | "otp">("email");
  const [isLoading, setIsLoading] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [captchaNeeded, setCaptchaNeeded] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  // Shown inline next to the form (role="alert") as well as in a toast, so the reason stays on screen.
  const [formError, setFormError] = useState<string | null>(null);
  const turnstileRef = useRef<any>(null);
  const captchaRef = useRef<HTMLDivElement>(null);
  const oauthError = new URLSearchParams(search).get("error");
  const oauthErrorMessage = oauthError === "google_access_denied"
    ? "Google did not allow this account to sign in. If this is a managed or testing Google app, the account must be approved by the app owner."
    : oauthError === "google_auth_failed" || oauthError === "auth_failed"
      ? "Google sign-in could not be completed. Please try again or use email verification."
      : null;

  // Resend-code cooldown: prevents silent rate-limit rejections after rapid taps.
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  // Start the cooldown each time the OTP step is shown.
  useEffect(() => {
    if (step === "otp") setResendCooldown(30);
  }, [step]);

  const { data: authProviders } = useQuery<{ google: boolean }>({
    queryKey: ["/api/auth/providers"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    staleTime: Infinity,
  });

  const handleSendOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!email || !email.includes("@")) {
      toast({
        title: "Invalid email",
        description: "Please enter a valid email address",
        variant: "destructive",
      });
      return;
    }

    if (TURNSTILE_SITE_KEY && !turnstileToken) {
      // Inline + focus, not a disabled button: the user can see exactly why
      // sending is blocked and where to act.
      setCaptchaNeeded(true);
      captchaRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setCaptchaNeeded(false);
    setFormError(null);

    setIsLoading(true);

    try {
      const response = await fetch("/api/auth/email/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          email,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        turnstileRef.current?.reset();
        setTurnstileToken(null);
        throw new Error(data.message || "Failed to send verification code");
      }

      toast({
        title: "Code sent!",
        description: "Check your email for the 6-digit verification code",
      });
      
      setStep("otp");
    } catch (error: any) {
      setFormError(error.message || "Failed to send verification code. Please try again.");
      toast({
        title: "Failed to send code",
        description: error.message || "Please try again",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!otpCode || otpCode.length !== 6) {
      toast({
        title: "Invalid code",
        description: "Please enter the 6-digit code from your email",
        variant: "destructive",
      });
      return;
    }

    setFormError(null);
    setIsLoading(true);

    try {
      const response = await fetch("/api/auth/email/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, code: otpCode }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Invalid verification code");
      }

      toast({
        title: "Welcome!",
        description: "You're now logged in.",
      });

      await queryClient.invalidateQueries({ queryKey: ["/api/auth/user"] });

      const params = new URLSearchParams(search);
      const redirectTo = params.get("redirect");

      // Fetch fresh user data to determine plan-based redirect
      // Only same-origin relative paths are honoured (rejects //host, /\host, encoded variants, schemes).
      let destination = safeRedirectPath(redirectTo);
      if (!destination) {
        try {
          const userData = await queryClient.fetchQuery<any>({
            queryKey: ["/api/auth/user"],
            staleTime: 0,
          });
          if (userData?.role === "admin") {
            destination = "/admin";
          } else {
            destination = isPaidTier(userData?.subscriptionStatus) ? "/pro-dashboard" : "/sponsor-monitor";
          }
        } catch {
          destination = "/sponsor-monitor";
        }
      }
      setLocation(destination);
    } catch (error: any) {
      setFormError(error.message || "Invalid or expired code");
      toast({
        title: "Verification failed",
        description: error.message || "Invalid or expired code",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendCode = async () => {
    setFormError(null);
    setIsLoading(true);
    try {
      const response = await fetch("/api/auth/email/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          email,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to resend code");
      }

      setResendCooldown(30);
      toast({
        title: "Code resent!",
        description: "Check your email for a new verification code",
      });
    } catch (error: any) {
      setFormError(error.message || "Failed to resend code");
      toast({
        title: "Failed to resend",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <PageLayout>
      <SEOHead
        title="Sign In | CheckByAI"
        description="Sign in to CheckByAI to verify your Certificate of Sponsorship documents. Access your verification history and manage your account."
        canonicalUrl="https://checkbyai.net/login"
      />
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 100, damping: 15 }}
          className="w-full max-w-md theme-card bg-card p-0"
        >
          <div className="text-center p-6 pb-0">
            <div className="flex justify-center mb-4">
              <BrandLogo size="lg" variant="auto" />
            </div>
            <h1 className="type-h2 text-foreground">Sign in to CheckByAI</h1>
            <p className="text-muted-foreground mt-2 text-sm">
              {step === "email" 
                ? "Enter your email to receive a verification code" 
                : "Enter the 6-digit code sent to your email"}
            </p>
          </div>
          <div className="p-6 space-y-6">
            {oauthErrorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{oauthErrorMessage}</span>
              </div>
            )}
            {formError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}
            <AnimatePresence mode="wait">
              {step === "email" ? (
                <motion.div
                  key="email-step"
                  initial={fadeUp.initial}
                  animate={fadeUp.animate}
                  exit={fadeUp.exit}
                  transition={fadeUp.transition}
                >
                  <form onSubmit={handleSendOTP} className="space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="email">Email address</Label>
                      <div className="relative">
                        <Mail className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                        <Input
                          id="email"
                          type="email"
                          placeholder="you@example.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          required
                          className="pl-10"
                          data-testid="input-email"
                        />
                      </div>
                    </div>

                    {TURNSTILE_SITE_KEY && (
                      <div className="flex flex-col items-center gap-1" ref={captchaRef}>
                        <Turnstile
                          ref={turnstileRef}
                          siteKey={TURNSTILE_SITE_KEY}
                          onSuccess={(token) => { setTurnstileToken(token); setCaptchaNeeded(false); }}
                          onExpire={() => setTurnstileToken(null)}
                          onError={() => setTurnstileToken(null)}
                          options={{ theme: "auto" }}
                        />
                        {captchaNeeded && !turnstileToken && (
                          <p id="captcha-hint" role="alert" className="text-xs text-destructive font-medium">
                            Complete the check above, then send the code.
                          </p>
                        )}
                      </div>
                    )}

                    <Button 
                      type="submit" 
                      className="w-full font-semibold" 
                      disabled={isLoading}
                      aria-describedby={captchaNeeded && !turnstileToken ? "captcha-hint" : undefined}
                      data-testid="button-send-otp"
                    >
                      {isLoading ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Sending code...
                        </>
                      ) : (
                        <>
                          <Mail className="mr-2 h-4 w-4" />
                          Send Verification Code
                        </>
                      )}
                    </Button>
                  </form>

                  {authProviders?.google && (
                    <>
                      <div className="relative my-6">
                        <div className="absolute inset-0 flex items-center">
                          <span className="w-full border-t border-border" />
                        </div>
                        <div className="relative flex justify-center text-xs uppercase">
                          <span className="bg-card px-2 text-muted-foreground">Or</span>
                        </div>
                      </div>
                      <GoogleLoginButton className="w-full" />
                    </>
                  )}
                </motion.div>
              ) : (
                <motion.div
                  key="otp-step"
                  initial={fadeUp.initial}
                  animate={fadeUp.animate}
                  exit={fadeUp.exit}
                  transition={fadeUp.transition}
                >
                  <form onSubmit={handleVerifyOTP} className="space-y-4">
                    <div className="flex items-center gap-2 text-sm text-muted-foreground mb-4">
                      <span>Code sent to <strong className="text-foreground">{email}</strong></span>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="otp-0">Verification Code</Label>
                      <OTPBoxes value={otpCode} onChange={setOtpCode} />
                    </div>

                    <Button 
                      type="submit" 
                      className="w-full font-semibold" 
                      disabled={isLoading || otpCode.length !== 6}
                      data-testid="button-verify-otp"
                    >
                      {isLoading ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Verifying...
                        </>
                      ) : (
                        <>
                          <CheckCircle className="mr-2 h-4 w-4" />
                          Verify &amp; Login
                        </>
                      )}
                    </Button>

                    <div className="flex items-center justify-between text-sm">
                      <button 
                        type="button"
                        onClick={() => {
                          setStep("email");
                          setOtpCode("");
                        }}
                        className="flex min-h-11 items-center gap-1 rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                        data-testid="button-back-to-email"
                      >
                        <ArrowLeft className="h-3 w-3" />
                        Change email
                      </button>
                      <button 
                        type="button"
                        onClick={handleResendCode}
                        disabled={isLoading || resendCooldown > 0}
                        className="min-h-11 rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50"
                        data-testid="button-resend-code"
                      >
                        {resendCooldown > 0 ? `Resend code in ${resendCooldown}s` : "Resend code"}
                      </button>
                    </div>
                  </form>
                </motion.div>
              )}
            </AnimatePresence>

            <p className="text-xs text-center text-muted-foreground">
              By continuing, you agree to our{" "}
              <a href="/terms.html" className="rounded text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Terms of Service</a>{" "}
              and{" "}
              <a href="/privacy.html" className="rounded text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Privacy Policy</a>
            </p>
          </div>
        </motion.div>
      </div>
    </PageLayout>
  );
}
