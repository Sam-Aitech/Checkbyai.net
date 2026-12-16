import type { Express } from "express";
import { storage } from "../storage";
import { authLimiter } from "../middleware/rateLimiter";
import { isAuthenticated } from "../auth";
import { success, fail } from "../lib/response";
import { asyncHandler } from "../lib/errorHandler";
import { toPublicUser } from "../utils/publicUser";
import { effectiveRole } from "../middleware/effectiveRole";

const PASSWORD_AUTH_RETIRED_MESSAGE =
  "Password authentication has been retired. Please sign in with email OTP or Google.";

export function registerAuthRoutes(app: Express): void {
  app.get('/api/auth/user', isAuthenticated, asyncHandler(async (req: any, res) => {
    const user = await storage.getUser(req.user.id);
    const cosEntitlement = await storage.getCosEntitlement(req.user.id);
    // Never return the password hash or a pending one-time code.
    // isOwner is cosmetic (the UI hides owner-only controls); the server enforces it on every route.
    const publicUser = toPublicUser(user);
    success(res, publicUser && {
      ...publicUser,
      credits: cosEntitlement?.credits ?? publicUser.credits,
      cosDailyPlanActive: cosEntitlement?.cosDailyPlanActive ?? false,
      cosDailyCreditsRemaining: cosEntitlement?.cosDailyCreditsRemaining ?? 0,
      isOwner: effectiveRole(user) === "owner",
    });
  }));

  // Password login and registration are permanently retired in favour of Email OTP + Google OAuth.
  app.post('/api/auth/login', authLimiter, (_req, res) => {
    fail(res, PASSWORD_AUTH_RETIRED_MESSAGE, 410);
  });

  app.post('/api/auth/register', authLimiter, (_req, res) => {
    fail(res, PASSWORD_AUTH_RETIRED_MESSAGE, 410);
  });

  app.get('/api/auth/check-limit', asyncHandler(async (req: any, res) => {
    if (!req.isAuthenticated()) {
      success(res, { canVerify: true, isAnonymous: true, verificationsLeft: 1 });
      return;
    }

    const userId = req.user.id;
    const entitlement = await storage.getCosEntitlement(userId);
    success(res, {
      canVerify: entitlement?.canVerify ?? false,
      hasAccess: entitlement?.hasAccess ?? false,
      isAnonymous: false,
      isUnlimited: entitlement?.isUnlimited ?? false,
      verificationsLeft: entitlement?.isUnlimited ? "unlimited" : (entitlement?.remaining ?? 0),
      accessSource: entitlement?.accessSource ?? "none",
    });
  }));
}
