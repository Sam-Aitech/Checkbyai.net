import { Link, useLocation } from "wouter";
import { Menu, X, LayoutDashboard, ChevronDown, Bell, Search, TrendingUp, BookOpen, Cpu, FileCheck, Code2, CreditCard, AlertTriangle, Info } from "lucide-react";
import UserProfile from "./UserProfile";
import Footer from "./Footer";
import BrandLogo from "./BrandLogo";
import { useState, useRef, useEffect, useCallback } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { useAuth } from "@/hooks/useAuth";
import { useHoverDropdown } from "@/hooks/useHoverDropdown";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ACCOUNT_LINKS, MY_CHECKS_LINK, NAV_GROUPS, type NavGroup, type NavIcon } from "@/lib/navigation";

interface PageLayoutProps {
  children: React.ReactNode;
  hideNav?: boolean;
  hideFooter?: boolean;
  darkNav?: boolean;
}

const ICONS: Record<NavIcon, React.ComponentType<{ className?: string }>> = {
  search: Search,
  bell: Bell,
  trend: TrendingUp,
  file: FileCheck,
  credit: CreditCard,
  alert: AlertTriangle,
  book: BookOpen,
  cpu: Cpu,
  code: Code2,
  info: Info,
};

/** Link and trigger colours for the two header surfaces. Ink uses the inverse tokens throughout. */
function tone(dark: boolean) {
  return {
    idle: dark
      ? "text-surface-inverse-muted hover:text-surface-inverse-foreground hover:bg-surface-inverse-foreground/10"
      : "text-muted-foreground hover:text-foreground hover:bg-muted",
    active: dark
      ? "text-surface-inverse-foreground bg-surface-inverse-foreground/10 font-semibold"
      : "text-primary bg-primary/10 font-semibold",
    ring: dark ? "focus-visible:ring-surface-inverse-accent" : "focus-visible:ring-primary",
    label: dark ? "text-surface-inverse-muted" : "text-muted-foreground",
    divider: dark ? "border-surface-inverse-border" : "border-border",
  };
}

function NavDropdown({ group, dark }: { group: NavGroup; dark: boolean }) {
  const [location] = useLocation();
  const { open, setOpen, wrapperRef, triggerRef, wrapperHandlers } = useHoverDropdown<HTMLButtonElement>();
  const t = tone(dark);
  const isChildActive = group.links.some((c) => location === c.href);

  return (
    <div ref={wrapperRef} className="relative" {...wrapperHandlers}>
      <button
        ref={triggerRef}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={cn(
          "flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-transparent",
          t.ring,
          isChildActive ? t.active : t.idle,
        )}
      >
        {group.label}
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-200", open && "rotate-180")} aria-hidden="true" />
      </button>

      <AnimatePresence>
        {open && (
          // pt-2 (not mt-2) keeps the visual gap inside this element's hit area, so the pointer can
          // travel from trigger to menu without a mouseleave firing.
          <div className="absolute left-0 top-full z-50 w-72 pt-2">
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ duration: 0.15 }}
              role="menu"
              className="overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
            >
              <div className="p-1.5">
                {group.links.map((child) => {
                  const Icon = child.icon ? ICONS[child.icon] : null;
                  const active = location === child.href;
                  const NavAnchor = child.href.startsWith("/guides/") ? "a" : Link;
                  return (
                    <NavAnchor
                      key={child.href}
                      href={child.href}
                      onClick={() => setOpen(false)}
                      role="menuitem"
                      className={cn(
                        "group flex items-start gap-3 rounded-md p-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                        active ? "bg-primary/10 text-primary" : "text-foreground hover:bg-muted",
                      )}
                    >
                      {Icon && <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", active ? "text-primary" : "text-muted-foreground")} aria-hidden="true" />}
                      <span>
                        <span className="mb-0.5 block text-sm font-semibold leading-none">{child.label}</span>
                        <span className="block text-xs leading-snug text-muted-foreground">{child.desc}</span>
                      </span>
                    </NavAnchor>
                  );
                })}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function PageLayout({ children, hideNav = false, hideFooter = false, darkNav = false }: PageLayoutProps) {
  const [location] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const shouldReduceMotion = useReducedMotion();
  const { isAuthenticated, isPro, isAdmin } = useAuth();
  const t = tone(darkNav);
  const ctaVariant = darkNav ? "inverse" : "default";

  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!mobileOpen) return;
      if (e.key === "Escape") {
        setMobileOpen(false);
        menuButtonRef.current?.focus();
        return;
      }
      if (e.key === "Tab" && mobileMenuRef.current) {
        const focusable = mobileMenuRef.current.querySelectorAll<HTMLElement>('a, button, [tabindex]:not([tabindex="-1"])');
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first) {
            e.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    },
    [mobileOpen],
  );

  useEffect(() => {
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  useEffect(() => {
    if (mobileOpen && mobileMenuRef.current) {
      mobileMenuRef.current.querySelector<HTMLElement>('a, button, [tabindex]:not([tabindex="-1"])')?.focus();
    }
  }, [mobileOpen]);

  useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileOpen]);

  const closeMobileMenu = () => {
    setMobileOpen(false);
    menuButtonRef.current?.focus();
  };

  const menuVariants = shouldReduceMotion
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : { initial: { height: 0, opacity: 0 }, animate: { height: "auto", opacity: 1 }, exit: { height: 0, opacity: 0 } };

  const pageVariants = shouldReduceMotion
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : { initial: { opacity: 0, y: 15 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -15 } };

  const hasDashboard = isPro || isAdmin;
  const showGetAlerts = !isAuthenticated && location !== "/pricing";

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {!hideNav && (
        <nav className={cn("sticky top-0 z-50 border-b", darkNav ? "border-surface-inverse-border bg-surface-inverse" : "border-border bg-background/95 backdrop-blur")}>
          <div className="mx-auto max-w-7xl px-6 md:px-8">
            <div className="flex h-16 items-center justify-between">
              <Link href="/" className="flex min-h-11 shrink-0 items-center">
                <BrandLogo variant={darkNav ? "dark" : "auto"} />
              </Link>

              <div className="hidden items-center gap-1 lg:flex">
                {NAV_GROUPS.map((group) => (
                  <NavDropdown key={group.label} group={group} dark={darkNav} />
                ))}
              </div>

              <div className="flex items-center gap-2">
                {isAuthenticated ? (
                  <>
                    <Link
                      href={MY_CHECKS_LINK.href}
                      aria-current={location === MY_CHECKS_LINK.href ? "page" : undefined}
                      className={cn("hidden min-h-11 items-center rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 sm:inline-flex", t.ring, location === MY_CHECKS_LINK.href ? t.active : t.idle)}
                    >
                      {MY_CHECKS_LINK.label}
                    </Link>
                    {hasDashboard ? (
                      <Button asChild size="sm" variant={ctaVariant} className="hidden sm:inline-flex">
                        <Link href="/pro-dashboard">
                          <LayoutDashboard aria-hidden="true" />
                          My dashboard
                        </Link>
                      </Button>
                    ) : (
                      ACCOUNT_LINKS.map((link) => (
                        <Link
                          key={link.href}
                          href={link.href}
                          className={cn("hidden min-h-11 items-center rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 sm:inline-flex", t.ring, t.idle)}
                        >
                          {link.label}
                        </Link>
                      ))
                    )}
                    <UserProfile />
                  </>
                ) : (
                  <>
                    <Link
                      href="/login"
                      className={cn("hidden min-h-11 items-center rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 sm:inline-flex", t.ring, t.idle)}
                    >
                      Sign in
                    </Link>
                    {showGetAlerts && (
                      <Button asChild size="sm" variant={ctaVariant} className="hidden sm:inline-flex">
                        <Link href="/pricing">
                          <Bell aria-hidden="true" />
                          Get alerts
                        </Link>
                      </Button>
                    )}
                  </>
                )}

                <button
                  ref={menuButtonRef}
                  type="button"
                  className={cn("flex min-h-11 min-w-11 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 lg:hidden", t.ring, t.idle)}
                  onClick={() => (mobileOpen ? closeMobileMenu() : setMobileOpen(true))}
                  aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
                  aria-expanded={mobileOpen}
                  aria-controls="mobile-nav"
                >
                  {mobileOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
                </button>
              </div>
            </div>
          </div>

          <AnimatePresence>
            {mobileOpen && (
              <>
                <button type="button" aria-label="Close navigation menu" className="fixed inset-0 z-40 cursor-default bg-surface-inverse/60 lg:hidden" onClick={closeMobileMenu} />
                <motion.div
                  id="mobile-nav"
                  ref={mobileMenuRef}
                  role="dialog"
                  aria-modal="true"
                  aria-label="Navigation menu"
                  initial={menuVariants.initial}
                  animate={menuVariants.animate}
                  exit={menuVariants.exit}
                  transition={shouldReduceMotion ? { duration: 0.15 } : { type: "spring", stiffness: 100, damping: 15 }}
                  className={cn("relative z-50 max-h-[calc(100svh-4rem)] overflow-y-auto border-t shadow-lg lg:hidden", t.divider, darkNav ? "bg-surface-inverse" : "bg-background")}
                >
                  <div className="space-y-4 px-5 py-4">
                    {NAV_GROUPS.map((group, i) => (
                      <div key={group.label} className={cn(i > 0 && cn("border-t pt-3", t.divider))}>
                        <p className={cn("mb-1 px-3 text-xs font-semibold uppercase tracking-widest", t.label)}>{group.label}</p>
                        {group.links.map((child) => {
                          const Icon = child.icon ? ICONS[child.icon] : null;
                          const NavAnchor = child.href.startsWith("/guides/") ? "a" : Link;
                          return (
                            <NavAnchor
                              key={child.href}
                              href={child.href}
                              onClick={closeMobileMenu}
                              aria-current={location === child.href ? "page" : undefined}
                              className={cn(
                                "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2",
                                t.ring,
                                location === child.href ? t.active : t.idle,
                              )}
                            >
                              {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
                              {child.label}
                            </NavAnchor>
                          );
                        })}
                      </div>
                    ))}

                    <div className={cn("space-y-2 border-t pt-3", t.divider)}>
                      {isAuthenticated ? (
                        <>
                        <Button asChild variant="outline" className="w-full" onClick={closeMobileMenu}>
                          <Link href={MY_CHECKS_LINK.href}>{MY_CHECKS_LINK.label}</Link>
                        </Button>
                        {hasDashboard ? (
                          <Button asChild variant={ctaVariant} className="w-full" onClick={closeMobileMenu}>
                            <Link href="/pro-dashboard">
                              <LayoutDashboard aria-hidden="true" />
                              My dashboard
                            </Link>
                          </Button>
                        ) : (
                          ACCOUNT_LINKS.map((link) => (
                            <Button key={link.href} asChild variant={ctaVariant} className="w-full" onClick={closeMobileMenu}>
                              <Link href={link.href}>{link.label}</Link>
                            </Button>
                          ))
                        )}
                        </>
                      ) : (
                        <>
                          <Link
                            href="/login"
                            onClick={closeMobileMenu}
                            className={cn("flex min-h-11 w-full items-center justify-center rounded-lg px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2", t.ring, t.idle)}
                          >
                            Sign in
                          </Link>
                          {showGetAlerts && (
                            <Button asChild variant={ctaVariant} className="w-full" onClick={closeMobileMenu}>
                              <Link href="/pricing">
                                <Bell aria-hidden="true" />
                                Get alerts
                              </Link>
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </nav>
      )}

      <main className="flex-1">
        <AnimatePresence mode="wait">
          <motion.div
            key={location}
            initial={pageVariants.initial}
            animate={pageVariants.animate}
            exit={pageVariants.exit}
            transition={shouldReduceMotion ? { duration: 0.15 } : { duration: 0.3, ease: "easeOut" }}
            className="h-full w-full"
          >
            <ErrorBoundary>{children}</ErrorBoundary>
          </motion.div>
        </AnimatePresence>
      </main>

      {!hideFooter && <Footer />}
    </div>
  );
}
