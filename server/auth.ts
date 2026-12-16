import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import passport from "passport";
import session from "express-session";
import type { Express, RequestHandler } from "express";
import connectPg from "connect-pg-simple";
import { storage } from "./storage";
import { db } from "./db";
import { notificationPreferences } from "@shared/schema";
import { eq } from "drizzle-orm";
import crypto from "crypto";
import { adminOtpEmailLimiter, adminOtpLimiter, otpEmailLimiter, otpLimiter, otpVerifyEmailLimiter } from "./middleware/rateLimiter";
import { getAppUrl } from "./utils/appUrl";
import { validateBody } from "./lib/validate";
import { sendOtpSchema, verifyOtpSchema } from "./validation/auth";
import { logger } from "./utils/logger";
import { sendResendRequest } from "./utils/emailTransport";
import { getTrustProxyHops } from "./utils/trustProxy";
import { getCachedUser } from "./utils/userCache";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  endSession,
  establishAuthenticatedSession,
  revokeOtherSessions,
  sessionCookieOptions,
} from "./utils/sessionSecurity";
import {
  GENERIC_OTP_FAILURE,
  OTP_TTL_MS,
  checkOtp,
  generateOtpCode,
  hashOtpCode,
  normalizeEmail,
  resetOtpAttempts,
} from "./services/emailOtp";


if (process.env.NODE_ENV === "production" && !process.env.REPLIT_DOMAINS) {
  // If we're on Replit but forgot domains, we cannot handle OAuth callbacks.
  // We only throw in production to allow local dev to work without these.
  logger.warn("REPLIT_DOMAINS not provided; Google OAuth callback redirects may fail.");
}

export function getSession(store?: session.Store) {
  const sessionTtl = SESSION_TTL_MS; // 1 week
  const pgStore = connectPg(session);
  // A store can be injected (tests use an in-memory one); production uses Postgres.
  const sessionStore = store ?? new pgStore({
    conString: process.env.DATABASE_URL,
    createTableIfMissing: false,
    ttl: sessionTtl,
    tableName: "sessions",
  });
  const sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret) throw new Error('SESSION_SECRET is required');
  // CSRF protection: sameSite: 'lax' cookies are standard and secure for JSON API endpoints without cross-origin write operations.
  return session({ // codeql[js/missing-token-validation] lgtm[js/missing-token-validation]
    secret: sessionSecret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    proxy: true,
    name: SESSION_COOKIE_NAME,
    cookie: sessionCookieOptions(),
  });
}

// Generate 6-digit OTP code
export function generateOTP(): string {
  return generateOtpCode();
}

// Send OTP via Resend email (for regular users)
export async function sendEmailOTP(email: string, code: string): Promise<boolean> {
  try {
    const response = await sendResendRequest("/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${process.env.RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from: "Check By AI <noreply@checkbyai.net>",
        to: [email],
        subject: "Your verification code for Check By AI",
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="background: linear-gradient(135deg, #003366 0%, #0066cc 100%); padding: 30px; border-radius: 10px 10px 0 0;">
              <h1 style="color: #ffffff; margin: 0; text-align: center;">Verify Your Email</h1>
            </div>
            <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
              <p style="color: #333; font-size: 16px;">Your verification code is:</p>
              <div style="background: linear-gradient(135deg, #f8f9fa 0%, #e9ecef 100%); padding: 25px; text-align: center; font-size: 36px; font-weight: bold; letter-spacing: 10px; margin: 20px 0; border-radius: 8px; color: #003366; border: 2px dashed #003366;">
                ${code}
              </div>
              <p style="color: #666; font-size: 14px;">This code will expire in <strong>10 minutes</strong>.</p>
              <hr style="border: none; border-top: 1px solid #e0e0e0; margin: 20px 0;">
              <p style="color: #999; font-size: 12px; text-align: center;">
                If you didn't request this code, please ignore this email.<br>
                This is an automated message from Check By AI.
              </p>
            </div>
          </div>
        `,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      logger.error({ err: error }, "Resend API error");
      return false;
    }

    return true;
  } catch (error) {
    logger.error({ err: error }, "Error sending email OTP");
    return false;
  }
}

// Send Admin OTP via Resend email
export async function sendAdminOTPViaResend(email: string, code: string): Promise<boolean> {
  try {
    const response = await sendResendRequest("/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${process.env.RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from: "Check By AI <noreply@checkbyai.net>",
        to: [email],
        subject: "Admin Login - Your Verification Code",
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="background: linear-gradient(135deg, #003366 0%, #0066cc 100%); padding: 30px; border-radius: 10px 10px 0 0;">
              <h1 style="color: #ffffff; margin: 0; text-align: center;">Admin Login</h1>
            </div>
            <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
              <p style="color: #333; font-size: 16px;">Your admin verification code is:</p>
              <div style="background: linear-gradient(135deg, #f8f9fa 0%, #e9ecef 100%); padding: 25px; text-align: center; font-size: 36px; font-weight: bold; letter-spacing: 10px; margin: 20px 0; border-radius: 8px; color: #003366; border: 2px dashed #003366;">
                ${code}
              </div>
              <p style="color: #666; font-size: 14px;">This code will expire in <strong>10 minutes</strong>.</p>
              <hr style="border: none; border-top: 1px solid #e0e0e0; margin: 20px 0;">
              <p style="color: #999; font-size: 12px; text-align: center;">
                If you didn't request this code, please ignore this email.<br>
                This is an automated message from Check By AI Admin Portal.
              </p>
            </div>
          </div>
        `,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      logger.error({ err: error }, "Resend API error");
      return false;
    }

    return true;
  } catch (error) {
    logger.error({ err: error }, "Error sending admin OTP via Resend");
    return false;
  }
}

export async function sendMasterPackageNotification(userEmail: string, userId: string): Promise<boolean> {
  try {
    const adminEmail = process.env.ADMIN_EMAIL || "admin@checkbyai.net";

    const adminResponse = await sendResendRequest("/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${process.env.RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from: "Check By AI <noreply@checkbyai.net>",
        to: [adminEmail],
        subject: "New Master Package Purchase - Expert Review Required",
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="background: linear-gradient(135deg, #7c3aed 0%, #a855f7 100%); padding: 30px; border-radius: 10px 10px 0 0;">
              <h1 style="color: #ffffff; margin: 0; text-align: center;">New Expert Review Request</h1>
            </div>
            <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
              <p style="color: #333333; font-size: 16px; line-height: 1.6;">
                A new Master Package has been purchased requiring expert document review.
              </p>
              <div style="background: #f8f4ff; padding: 20px; border-radius: 8px; margin: 20px 0;">
                <p style="margin: 5px 0;"><strong>Customer Email:</strong> ${userEmail}</p>
                <p style="margin: 5px 0;"><strong>User ID:</strong> ${userId}</p>
                <p style="margin: 5px 0;"><strong>SLA:</strong> 24-hour response required</p>
              </div>
              <p style="color: #666666; font-size: 14px;">
                Please log in to the admin portal to review pending expert requests.
              </p>
              <div style="text-align: center; margin-top: 25px;">
                <a href="${getAppUrl()}/admin" style="background: linear-gradient(135deg, #7c3aed 0%, #a855f7 100%); color: white; padding: 12px 30px; text-decoration: none; border-radius: 6px; font-weight: bold;">
                  Go to Admin Portal
                </a>
              </div>
            </div>
          </div>
        `,
      }),
    });

    if (!adminResponse.ok) {
      logger.error({ err: await adminResponse.text() }, "Failed to send admin notification");
    }

    const userResponse = await sendResendRequest("/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${process.env.RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from: "Check By AI <noreply@checkbyai.net>",
        to: [userEmail],
        subject: "Master Package Purchase Confirmed - Expert Review",
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <div style="background: linear-gradient(135deg, #7c3aed 0%, #a855f7 100%); padding: 30px; border-radius: 10px 10px 0 0;">
              <h1 style="color: #ffffff; margin: 0; text-align: center;">Master Package Confirmed</h1>
            </div>
            <div style="background: #ffffff; padding: 30px; border: 1px solid #e0e0e0; border-top: none; border-radius: 0 0 10px 10px;">
              <p style="color: #333333; font-size: 16px; line-height: 1.6;">
                Thank you for purchasing our Master Package with priority expert review!
              </p>
              <div style="background: #f8f4ff; padding: 20px; border-radius: 8px; margin: 20px 0;">
                <h3 style="color: #7c3aed; margin-top: 0;">What's Next?</h3>
                <ul style="color: #333333; padding-left: 20px;">
                  <li>Upload your document in the dashboard</li>
                  <li>Our expert team will review it within 24 hours</li>
                  <li>You'll receive a detailed analysis report via email</li>
                </ul>
              </div>
              <p style="color: #666666; font-size: 14px;">
                If you have any questions, please contact our support team.
              </p>
              <div style="text-align: center; margin-top: 25px;">
                <a href="${getAppUrl()}/dashboard" style="background: linear-gradient(135deg, #7c3aed 0%, #a855f7 100%); color: white; padding: 12px 30px; text-decoration: none; border-radius: 6px; font-weight: bold;">
                  Upload Your Document
                </a>
              </div>
            </div>
          </div>
        `,
      }),
    });

    if (!userResponse.ok) {
      logger.error({ err: await userResponse.text() }, "Failed to send user confirmation");
      return false;
    }

    logger.info(`Master Package notification emails sent for user ${userId}`);
    return true;
  } catch (error) {
    logger.error({ err: error }, "Error sending Master Package notifications");
    return false;
  }
}

export async function setupAuth(app: Express, options: { sessionStore?: session.Store } = {}) {
  app.set("trust proxy", getTrustProxyHops());
  app.use(getSession(options.sessionStore));
  app.use(passport.initialize());
  app.use(passport.session());

  // Google OAuth Strategy
  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    const configuredAppUrl = process.env.APP_URL?.trim().replace(/\/+$/, "");
    const replitDomain = process.env.REPLIT_DOMAINS
      ?.split(",")
      .map((domain) => domain.trim())
      .find(Boolean);
    const appUrl = configuredAppUrl || (replitDomain ? `https://${replitDomain}` : null);
    if (!appUrl) {
      logger.warn('[Auth] APP_URL and REPLIT_DOMAINS are both missing — Google OAuth callback may not work correctly');
    }
    const currentDomain = appUrl || 'localhost:5000';
    const fullCallbackURL = currentDomain.includes('localhost') 
      ? `http://${currentDomain}/api/auth/google/callback`
      : `${currentDomain}/api/auth/google/callback`;

    logger.info(
      {
        callbackUrl: fullCallbackURL,
        callbackUrlSource: configuredAppUrl ? "APP_URL" : replitDomain ? "REPLIT_DOMAINS" : "fallback",
      },
      "[Auth] Google OAuth configured",
    );
    
    passport.use(new GoogleStrategy({
      clientID: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL: fullCallbackURL,
      state: true,
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        // Check if user exists by Google ID
        let user = await storage.getUserByGoogleId(profile.id);
        
        if (!user) {
          // Create new user with Google profile
          const userId = `google_${profile.id}`;
          user = await storage.upsertUser({
            id: userId,
            googleId: profile.id,
            email: profile.emails?.[0]?.value || null,
            firstName: profile.name?.givenName || null,
            lastName: profile.name?.familyName || null,
            profileImageUrl: profile.photos?.[0]?.value || null,
            authProvider: 'google',
            isVerified: true,
          });
        }
        
        // Create session user object
        const sessionUser = {
          id: user.id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          profileImageUrl: user.profileImageUrl,
          role: user.role,
          authProvider: user.authProvider,
        };
        
        return done(null, sessionUser);
      } catch (error) {
        return done(error, false);
      }
    }));
  }

  passport.serializeUser((user: any, cb) => cb(null, user.id));
  passport.deserializeUser(async (data: any, cb) => {
    try {
      // Handle both old sessions (full user object) and new sessions (just ID string)
      const userId = typeof data === "string" ? data : data?.id;
      if (!userId) return cb(null, false);
      // 15s single-flight cache — this runs on every authenticated request
      // and was previously one DB round-trip each time. See utils/userCache.ts.
      const user = await getCachedUser(userId, (id) => storage.getUser(id));
      cb(null, user || false);
    } catch (err) {
      cb(err, null);
    }
  });

  // Lets the login page know whether to show the Google button — Google
  // OAuth is optional and hidden client-side when not configured.
  app.get("/api/auth/providers", (req, res) => {
    res.json({
      success: true,
      data: { google: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) },
    });
  });

  // Google OAuth routes
  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    app.get("/api/auth/google",
      passport.authenticate("google", { scope: ["profile", "email"] })
    );

    app.get("/api/auth/google/callback", (req, res, next) => {
      const providerError = typeof req.query.error === "string" ? req.query.error : null;
      if (providerError) {
        logger.warn(
          {
            providerError,
            errorDescription: typeof req.query.error_description === "string"
              ? req.query.error_description
              : undefined,
          },
          "[Auth] Google rejected the OAuth request",
        );
        const errorCode = providerError === "access_denied"
          ? "google_access_denied"
          : "google_auth_failed";
        return res.redirect(`/login?error=${errorCode}`);
      }

      passport.authenticate("google", (error: unknown, user: any, info: unknown) => {
        if (error) {
          logger.error(
            {
              err: error instanceof Error ? error.message : String(error),
              info: typeof info === "string" ? info : undefined,
            },
            "[Auth] Google OAuth callback failed",
          );
          return res.redirect("/login?error=google_auth_failed");
        }

        if (!user) {
          logger.warn(
            { info: typeof info === "string" ? info : undefined },
            "[Auth] Google OAuth returned no user",
          );
          return res.redirect("/login?error=google_auth_failed");
        }

        establishAuthenticatedSession(req, user).then(
          () => res.redirect("/sponsor-monitor"),
          (loginError: unknown) => {
            logger.error(
              {
                err: loginError instanceof Error ? loginError.message : String(loginError),
              },
              "[Auth] Failed to create Google OAuth session",
            );
            return res.redirect("/login?error=google_auth_failed");
          },
        );
      })(req, res, next);
    });
  }

  // Email OTP: Send verification code
  app.post("/api/auth/email/send-otp", otpLimiter, validateBody(sendOtpSchema), otpEmailLimiter, async (req, res) => {
    try {
      const { email, turnstileToken } = req.body;

      // Cloudflare Turnstile CAPTCHA verification
      // If TURNSTILE_SECRET_KEY is set, verify the token; skip in dev if key absent
      const turnstileSecret = process.env.TURNSTILE_SECRET_KEY;
      if (turnstileSecret) {
        if (!turnstileToken) {
          return res.status(400).json({ message: "CAPTCHA verification required" });
        }
        try {
          const cfRes = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              secret: turnstileSecret,
              response: turnstileToken,
              remoteip: req.ip,
            }),
          });
          const cfData = await cfRes.json() as { success: boolean };
          if (!cfData.success) {
            return res.status(400).json({ message: "CAPTCHA verification failed. Please try again." });
          }
        } catch (cfError) {
          logger.error({ err: cfError }, "Turnstile verification error");
          return res.status(500).json({ message: "CAPTCHA verification unavailable. Please try again." });
        }
      }

      // Generate OTP and set expiry (10 minutes)
      const code = generateOtpCode();
      const expiry = new Date(Date.now() + OTP_TTL_MS);

      // Check if user exists
      const existingUser = await storage.getUserByEmail(email);
      
      if (!existingUser) {
        // Create new user
        const userId = `email_${crypto.randomUUID()}`;
        await storage.upsertUser({
          id: userId,
          email,
          authProvider: 'email',
          isVerified: false,
        });
      }

      // Store only a keyed hash of the code, bound to this address and the "user" flow,
      // and give the new code a fresh attempt budget.
      await storage.updateUserVerificationCode(email, hashOtpCode(email, code, "user"), expiry);
      await resetOtpAttempts(email, "user");

      // Send email
      const sent = await sendEmailOTP(email, code);
      
      if (!sent) {
        return res.status(500).json({ message: "Failed to send verification email" });
      }

      res.json({ message: "Verification code sent to your email" });
    } catch (error) {
      logger.error({ err: error }, "Error sending OTP");
      res.status(500).json({ message: "Failed to send verification code" });
    }
  });

  // Email OTP: Verify code
  app.post("/api/auth/email/verify-otp", otpLimiter, validateBody(verifyOtpSchema), otpVerifyEmailLimiter, async (req, res) => {
    try {
      const { email, code } = req.body;

      const user = await storage.getUserByEmail(email);

      // One outcome for unknown account, wrong code, expired code and exhausted attempts, with
      // identical hashing and attempt accounting in every case (no account enumeration).
      const otpOk = await checkOtp(email, code, "user", user);
      if (!otpOk || !user) {
        return res.status(400).json({ message: GENERIC_OTP_FAILURE });
      }

      // Mark user as verified
      const verifiedUser = await storage.verifyUser(email);

      if (!verifiedUser) {
        return res.status(500).json({ message: "Failed to verify user" });
      }

      // First-time email-OTP users have no notification_preferences row, which
      // would silently block them from ever receiving email alerts (free tier
      // included) even though their email is already verified. Default one in.
      // Preference provisioning is non-critical to authentication: a schema
      // mismatch or transient database error must not turn a valid code into a
      // failed login. The next preferences request can retry after the schema
      // is repaired.
      try {
        const existingPrefs = await db
          .select({ id: notificationPreferences.id })
          .from(notificationPreferences)
          .where(eq(notificationPreferences.userId, verifiedUser.id))
          .limit(1);
        if (existingPrefs.length === 0) {
          await db.insert(notificationPreferences).values({
            userId: verifiedUser.id,
            emailEnabled: true,
            email: verifiedUser.email,
          });
        }
      } catch (preferenceError) {
        logger.warn(
          {
            errorType: preferenceError instanceof Error ? preferenceError.name : typeof preferenceError,
          },
          "[Auth] Default notification preferences could not be provisioned; continuing login",
        );
      }

      // Create session
      const sessionUser = {
        id: verifiedUser.id,
        email: verifiedUser.email,
        firstName: verifiedUser.firstName,
        lastName: verifiedUser.lastName,
        role: verifiedUser.role,
        authProvider: verifiedUser.authProvider,
      };

      try {
        await establishAuthenticatedSession(req, sessionUser);
      } catch {
        return res.status(500).json({ message: "Failed to create session" });
      }
      res.json({ message: "Login successful", user: sessionUser });
    } catch (error) {
      logger.error({ err: error }, "Error verifying OTP");
      res.status(500).json({ message: "Failed to verify code" });
    }
  });

  // Admin OTP: Send verification code via Resend
  app.post("/api/auth/admin/send-otp", adminOtpLimiter, validateBody(sendOtpSchema), adminOtpEmailLimiter, async (req, res) => {
    try {
      const { email, turnstileToken } = req.body;

      if (process.env.TURNSTILE_SECRET_KEY && !turnstileToken) {
        return res.status(400).json({ message: "CAPTCHA verification required" });
      }

      if (process.env.TURNSTILE_SECRET_KEY) {
        const turnstileResponse = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            secret: process.env.TURNSTILE_SECRET_KEY,
            response: turnstileToken,
          }),
        });
        const turnstileData = await turnstileResponse.json();
        if (!turnstileData.success) {
          return res.status(400).json({ message: "CAPTCHA verification failed" });
        }
      }

      // Same lookup and the same response for every address: the reply never reveals whether the
      // address is the admin address, and the email is dispatched in the background so response
      // time does not depend on it either.
      const envAdminEmail = process.env.ADMIN_EMAIL;
      const isAdminEmail = !!envAdminEmail && normalizeEmail(email) === normalizeEmail(envAdminEmail);
      const existingAdminUser = await storage.getUserByEmail(email);

      if (isAdminEmail) {
        const code = generateOtpCode();
        const expiry = new Date(Date.now() + OTP_TTL_MS);

        if (!existingAdminUser) {
          await storage.upsertUser({
            id: "admin_" + crypto.randomUUID(),
            email: email,
            authProvider: "admin",
            role: "admin",
            isVerified: true,
          });
        }

        await storage.updateUserVerificationCode(email, hashOtpCode(email, code, "admin"), expiry);
        await resetOtpAttempts(email, "admin");

        void sendAdminOTPViaResend(email, code)
          .then((sent) => {
            if (!sent) logger.error("Admin OTP email could not be sent");
          })
          .catch((err) => logger.error({ err }, "Admin OTP email dispatch failed"));
      }

      res.json({ message: "Verification code sent to your email" });
    } catch (error) {
      logger.error({ err: error }, "Error sending admin OTP");
      res.status(500).json({ message: "Failed to send verification code" });
    }
  });

  // Admin OTP: Verify code and login
  app.post("/api/auth/admin/verify-otp", adminOtpLimiter, validateBody(verifyOtpSchema), otpVerifyEmailLimiter, async (req, res) => {
    try {
      const { email, code } = req.body;

      const envAdminEmail = process.env.ADMIN_EMAIL;
      const isAdminEmail = !!envAdminEmail && normalizeEmail(email) === normalizeEmail(envAdminEmail);

      // Non-admin addresses, unknown accounts, wrong and expired codes are indistinguishable.
      const found = await storage.getUserByEmail(email);
      const user = isAdminEmail ? found : undefined;
      const otpOk = await checkOtp(email, code, "admin", user);
      if (!otpOk || !user) {
        return res.status(400).json({ message: GENERIC_OTP_FAILURE });
      }

      // Clear verification code and ensure admin role
      const updatedUser = await storage.upsertUser({
        ...user,
        role: "admin",
        verificationCode: null,
        codeExpiry: null,
      });

      // Create session
      const sessionUser = {
        id: updatedUser.id,
        email: updatedUser.email,
        username: updatedUser.username || updatedUser.email,
        firstName: updatedUser.firstName,
        lastName: updatedUser.lastName,
        role: 'admin',
        authProvider: 'admin',
      };

      try {
        await establishAuthenticatedSession(req, sessionUser);
      } catch {
        return res.status(500).json({ message: "Failed to create session" });
      }
      // Privilege elevation: sessions opened for this account before admin login are revoked.
      await revokeOtherSessions(updatedUser.id, req.sessionID);
      res.json({ message: "Login successful", user: sessionUser });
    } catch (error) {
      logger.error({ err: error }, "Error verifying admin OTP");
      res.status(500).json({ message: "Failed to verify code" });
    }
  });

  // Logout
  app.post("/api/auth/logout", async (req, res) => {
    try {
      await endSession(req, res);
    } catch (err) {
      logger.error({ err }, "[Auth] Logout failed");
    }
    res.json({ message: "Logged out successfully" });
  });
}

export const isAuthenticated: RequestHandler = async (req, res, next) => {
  if (!req.isAuthenticated()) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  next();
};

export const isAdmin: RequestHandler = async (req, res, next) => {
  if (!req.isAuthenticated()) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    const user = req.user as any;
    const userId = user.id;
    const dbUser = await storage.getUser(userId);
    
    if (!dbUser || dbUser.role !== 'admin') {
      return res.status(403).json({ message: "Admin access required" });
    }

    next();
  } catch (err) {
    next(err);
  }
};
