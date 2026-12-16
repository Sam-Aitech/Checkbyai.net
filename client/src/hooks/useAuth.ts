import { useQuery } from "@tanstack/react-query";
import type { User } from "@shared/schema";
import { resolveTier, isPaidTier, isPastDue, type PlanTier } from "@shared/planTiers";

export function useAuth() {
  const { data: user, isLoading, error } = useQuery<User & { isOwner?: boolean }>({
    queryKey: ["/api/auth/user"],
    retry: false,
    refetchInterval: false,
    refetchOnWindowFocus: true,
    staleTime: 60 * 1000, // 1 minute
    enabled: true, // Always try once
    throwOnError: false, // Don't throw on 401 errors
  });

  // Consider 401 as "not authenticated" rather than an error
  const isAuthenticated = !!user && !error;
  const tier: PlanTier = resolveTier(user?.subscriptionStatus);

  return {
    user,
    isLoading: isLoading && !error, // Don't show loading if we know it's a 401
    isAuthenticated,
    isAdmin: user?.role === 'admin',
    // Cosmetic only (hides owner-only controls); the server enforces ownership on every route.
    isOwner: user?.isOwner === true,
    tier,
    isPro: isAuthenticated && isPaidTier(user?.subscriptionStatus),
    isPastDue: isPastDue(user?.subscriptionStatus),
  };
}