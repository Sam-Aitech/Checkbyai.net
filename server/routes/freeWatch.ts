import type { Express } from "express";
import { z } from "zod";
import { createLimiter } from "../middleware/rateLimiter";
import { emailRateKey, clientIpKey } from "../utils/rateLimitKeys";
import { asyncHandler } from "../lib/errorHandler";
import { ApiError } from "../lib/apiError";
import { success } from "../lib/response";
import { logger } from "../utils/logger";
import { storage } from "../storage";
import { establishAuthenticatedSession } from "../utils/sessionSecurity";
import { confirmFreeWatch, requestFreeWatch, unsubscribeFreeWatch } from "../services/freeWatch";

const HOUR = 60 * 60 * 1000;

const ipLimiter = createLimiter({ prefix: "rl:free-watch-ip:", windowMs: HOUR, max: 10, message: "Too many requests, please try again later." });
const emailLimiter = createLimiter({
  prefix: "rl:free-watch-email:", windowMs: HOUR, max: 3, message: "Too many requests, please try again later.",
  keyGenerator: (req) => emailRateKey((req.body as { email?: unknown } | undefined)?.email) || clientIpKey(req),
});
const tokenLimiter = createLimiter({ prefix: "rl:free-watch-token:", windowMs: HOUR, max: 30, message: "Too many requests, please try again later." });

const submitSchema = z.object({
  email: z.string().trim().email().max(254),
  fingerprint: z.string().min(1).max(500),
  turnstileToken: z.string().max(4000).optional(),
  website: z.string().max(200).optional(), // honeypot: real users leave this empty
});

async function turnstileOk(token: string | undefined): Promise<boolean> {
  if (!process.env.TURNSTILE_SECRET_KEY) return true;
  if (!token) return false;
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret: process.env.TURNSTILE_SECRET_KEY, response: token }),
  });
  const data = await r.json() as { success?: boolean };
  return !!data.success;
}

export function registerFreeWatchRoutes(app: Express): void {
  app.post("/api/free-watch", ipLimiter, emailLimiter, asyncHandler(async (req, res) => {
    const parsed = submitSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, "Enter a valid email address.");
    const { email, fingerprint, turnstileToken, website } = parsed.data;
    // Bots that fill the honeypot get the same reply and nothing is sent.
    if (website) { success(res, { submitted: true }); return; }
    if (!(await turnstileOk(turnstileToken))) throw new ApiError(400, "CAPTCHA verification failed");
    const found = await requestFreeWatch(email, fingerprint);
    if (!found) throw new ApiError(404, "We could not find that employer on the register.");
    // Identical response whether or not the address already has an account or signup.
    success(res, { submitted: true });
  }));

  app.post("/api/free-watch/confirm", tokenLimiter, asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as { token?: unknown; id?: unknown };
    const token = typeof body.token === "string" ? body.token : "";
    if (!/^[a-f0-9]{64}$/.test(token)) throw new ApiError(400, "This confirmation link is not valid or has expired.");
    const result = await confirmFreeWatch(token);
    if (!result) throw new ApiError(400, "This confirmation link is not valid or has expired.");
    let signedIn = false;
    if (result.userId) {
      const user = await storage.getUser(result.userId);
      if (user) {
        try {
          await establishAuthenticatedSession(req, {
            id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName,
            role: user.role, authProvider: user.authProvider,
          } as Express.User);
          signedIn = true;
        } catch (err) {
          logger.error({ err }, "[FreeWatch] Could not sign in after confirmation");
        }
      }
    }
    success(res, { organisationName: result.organisationName, signedIn });
  }));

  app.post("/api/free-watch/unsubscribe", tokenLimiter, asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as { token?: unknown; id?: unknown };
    const id = Number(body.id);
    const token = typeof body.token === "string" ? body.token : "";
    if (!(await unsubscribeFreeWatch(id, token))) throw new ApiError(400, "This unsubscribe link is not valid.");
    success(res, { unsubscribed: true });
  }));
}
