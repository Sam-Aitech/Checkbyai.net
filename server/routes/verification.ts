import type { Express } from "express";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { storage } from "../storage";
import { db } from "../db";
import {
  attachPdfVerdictEvidence,
  buildAdminOverrideEvidence,
  chargeVerificationUsage,
} from "../services/verificationShared";
import { withRetry } from "../utils/dbRetry";
import { invalidateUserCache } from "../utils/userCache";
import { verificationResults, type TrustedPattern } from "@shared/schema";
import { isAuthenticated } from "../auth";
import { receiptVerifyLimiter, verifyLimiter } from "../middleware/rateLimiter";
import { PDFAnalyzer } from "../services/pdfAnalyzer";
import { COSAuthenticityChecker, runCosAuthenticityCheck } from "../services/cosAuthenticityChecker";
import { getClientIp, hashIpAddress } from "../ipRateLimit";
import { isProbeObserverEnabled, observeProbe, probeHoldFor, type ProbeAssessment } from "../services/probeDetector";
import { sanitizeUploadPath, assertSafeUploadFilename, toConfinedFsPath } from "../utils/uploadGuard";
import { UPLOAD_PROFILES, uploadSinglePdf, verifyUploadedFiles, withUploadCleanup } from "../utils/uploadPolicy";
import { combineWithCosVerdict } from "../utils/cosVerdictCombiner";
import { resolveVerificationWithTrust } from "../utils/trustedReference";
import { success } from "../lib/response";
import { asyncHandler } from "../lib/errorHandler";
import { ApiError } from "../lib/apiError";
import { logger } from "../utils/logger";
import { isQueueAvailable, getPdfVerifyQueue } from "../services/jobQueue";
import { storePdfUpload } from "../utils/pdfUploadStore";
import { RECEIPT_SIGNATURE_VERSION, signReceipt, verifyReceiptSignature, type ReceiptFields } from "../utils/receiptSignature";
import { shapeVerificationForViewer, finalVerdict, type DisclosureRow, type ViewerResult } from "../utils/resultDisclosure";
import { decideReviewRoute, engineFailureRoute, resolveDisclosureTier, type ReviewRoute } from "../services/reviewRouting";
import { notifyAdminPendingReview, emailInstantResult } from "../services/reviewNotifications";

function userIsAdmin(user: any): boolean {
  return user?.role === "admin";
}

/**
 * The single place a stored verification becomes something a user may see.
 * Non-admins get a verdict (or a "please wait" state) and nothing else; admins
 * additionally get the full engine output. `consume` is false for list views so
 * browsing history can never use up a single-check's one-time view.
 */
async function buildViewerPayload(row: any, user: any, opts: { consume: boolean }): Promise<{ verification: ViewerResult } & Record<string, unknown>> {
  const { viewer, markViewed } = shapeVerificationForViewer(row as DisclosureRow, new Date(), { consume: opts.consume });
  if (markViewed && opts.consume) {
    await storage.markVerificationViewed(row.id).catch((err: unknown) => logger.warn({ err }, "[Verify] could not record first view"));
  }
  const payload: { verification: ViewerResult } & Record<string, unknown> = { verification: viewer };
  if (userIsAdmin(user)) {
    payload.admin = {
      result: row.result,
      confidence: row.confidence,
      reviewState: row.reviewState ?? null,
      pendingReason: row.pendingReason ?? null,
      checks: (row.analysisDetails as any)?.checks || [],
      mismatchedFields: (row.analysisDetails as any)?.mismatchedFields || [],
      cosCheck: (row.analysisDetails as any)?.cosCheck ?? null,
      metadata: row.metadata ?? {},
    };
  }
  return payload;
}

function buildAdminOverrideAnalysis(status: 'fake' | 'approved', reason: string) {
  const isFake = status === 'fake';
  return {
    result: isFake ? 'fake' : 'genuine',
    confidence: 99,
    details: {
      summary: `This document was previously reviewed by an administrator and confirmed ${isFake ? 'fake' : 'genuine'}. ${reason}`,
    },
    checks: [
      {
        name: 'Admin Human Review Override',
        passed: !isFake,
        severity: isFake ? 'critical' : 'info',
        message: isFake
          ? `A human administrator has reviewed this exact document and determined it is NOT genuine. Reason: ${reason}`
          : `A human administrator has reviewed this exact document and confirmed it IS genuine. ${reason}`,
      },
    ],
  };
}

function generateReceiptId(): string {
  const random1 = crypto.randomBytes(4).toString('hex').toUpperCase();
  const random2 = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `CBA-${random1}-${random2}`;
}

// Callers must pass an already-sanitized path (sanitizeUploadPath()) — this
// function itself re-derives a confined path before touching the filesystem.
async function generateDocumentHash(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(toConfinedFsPath(filePath));
    stream.on('data', (d) => hash.update(d));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export function registerVerificationRoutes(app: Express): void {
  app.get('/api/verify/status/:jobId', isAuthenticated, asyncHandler(async (req: any, res) => {
    const { jobId } = req.params;
    if (!jobId) throw new ApiError(400, "jobId required");
    const requestingUser = await storage.getUser(req.user.id);
    // jobId is `verify-${documentHash.slice(0,16)}-${userId}-${nonce}`, not a
    // receiptId (`CBA-XXXXXXXX-XXXXXXXX`), so the fallback lookups below (used
    // once BullMQ evicts the job record via removeOnComplete/removeOnFail)
    // must match on that format, not storage.getVerificationByReceiptId(),
    // which never matches a jobId and made a genuinely completed
    // verification permanently report "not_found" once its job aged out.
    // Greedy `.+` for userId (not `.+?`) so a userId containing its own
    // hyphens (e.g. a UUID) is captured whole: it backtracks only enough to
    // satisfy the required trailing `-<8 hex>` nonce.
    const jobIdMatch = /^verify-([0-9a-f]{16})-(.+)-[0-9a-f]{8}$/.exec(jobId);
    // The acting principal is the authenticated session user. The userId embedded in a
    // client-supplied jobId is never trusted: the fallback is scoped to the session user,
    // so another user's jobId simply resolves to "not_found".
    const lookupFallback = async () => {
      if (!jobIdMatch) return null;
      const [, hashPrefix, embeddedUserId] = jobIdMatch;
      if (embeddedUserId !== req.user.id) return null;
      return storage.getVerificationByDocHashPrefixAndUser(hashPrefix, req.user.id).catch(() => null);
    };
    const completedPayload = async (row: any, extra: Record<string, unknown> = {}) => ({
      status: "completed",
      progress: 100,
      verificationId: row.id,
      receiptId: row.receiptId,
      ...extra,
      ...(await buildViewerPayload(row, requestingUser, { consume: true })),
    });
    const queue = getPdfVerifyQueue();
    if (!queue) {
      const v = await lookupFallback();
      if (v) success(res, await completedPayload(v));
      else success(res, { status: "not_found" });
      return;
    }
    const job = await queue.getJob(jobId);
    // Job data is written server-side at enqueue time: enforce ownership before revealing
    // state, progress, failure reasons or the verification payload.
    if (job && job.data?.userId !== req.user.id) {
      success(res, { status: "not_found" });
      return;
    }
    if (!job) {
      const byHash = await lookupFallback();
      if (byHash) success(res, await completedPayload(byHash));
      else success(res, { status: "not_found" });
      return;
    }
    const state = await job.getState();
    const progress = (job.progress as number) || 0;
    if (state === "completed") {
      const receiptId = (job.returnvalue as any)?.receiptId;
      const row = receiptId ? await storage.getVerificationByReceiptId(receiptId) : undefined;
      if (!row || row.userId !== req.user.id) {
        success(res, { status: "not_found" });
        return;
      }
      success(res, await completedPayload(row, { jobId }));
    }
    else if (state === "failed") success(res, { status: "failed", progress });
    else if (state === "active") success(res, { status: "active", progress });
    else success(res, { status: state, progress });
  }));

  // Unauthenticated requests are rejected BEFORE multer runs, so they can never write to disk.
  const requireBetaLogin = (req: any, _res: any, next: any) => {
    if (!req.isAuthenticated()) {
      return next(new ApiError(403, 'CoS Check is currently in closed beta. Please log in and request access.', 'beta_login_required'));
    }
    next();
  };

  app.post('/api/verify', verifyLimiter, requireBetaLogin, uploadSinglePdf, asyncHandler(withUploadCleanup(async (req: any, res) => {
    if (!req.isAuthenticated()) {
      throw new ApiError(403, 'CoS Check is currently in closed beta. Please log in and request access.', 'beta_login_required');
    }

    const betaUserId = req.user.id;
    const betaUser = betaUserId ? await storage.getUser(betaUserId) : null;
    if (!betaUser) {
      throw new ApiError(404, 'User not found');
    }

    const isAdminUser = betaUser.role === 'admin';
    const entitlement = await storage.getCosEntitlement(betaUserId);
    if (!entitlement?.hasAccess) {
      if (entitlement?.accessSource === "restricted") {
        throw new ApiError(403, 'Your account is restricted. Please contact support.', 'account_restricted');
      }
      throw new ApiError(403, 'Your account is pending COS Check access. Please contact support or upgrade your subscription.', 'cos_access_denied');
    }

    if (!req.file) {
      throw new ApiError(400, 'No file uploaded');
    }

    const safeFilePath = sanitizeUploadPath(req.file.path);

    // Everything below reads/uses safeFilePath — the local temp file is pure
    // per-request scratch space (never touched by anything outside this
    // process), so one guaranteed cleanup point here replaces what used to
    // be six manually-scattered unlink calls, and — unlike the old code —
    // also covers assertSafeUploadFilename() throwing, which previously left
    // the file orphaned with no cleanup path at all.
    try {
      assertSafeUploadFilename(req.file.originalname);

      // The multer fileFilter only checks the client-supplied mimetype, which any
      // client can spoof. Read the file's actual magic bytes before doing anything
      // else with it.
      try {
        await verifyUploadedFiles(req, UPLOAD_PROFILES.singlePdf);
      } catch (err) {
        throw new ApiError(400, "Uploaded file is not a valid PDF.");
      }

      // Always defined: the isAuthenticated() check above throws before this
      // point otherwise. Typed as `string` (not `string | undefined`) so
      // Queue<PdfVerifyJobData>.add() below — PdfVerifyJobData.userId is
      // required — actually enforces that at compile time instead of silently
      // accepting an unchecked possibly-undefined value.
      const userId: string = betaUserId;

      if (entitlement.consumptionSource === "daily" && !betaUser.ipExempt && !isAdminUser) {
        const clientIp = getClientIp(req);
        const hashedIp = hashIpAddress(clientIp);
        const ipRecord = await storage.getIpVerification(hashedIp);
        if (ipRecord) {
          const lastVerification = new Date(ipRecord.lastVerificationDate);
          const now = new Date();
          const daysSinceVerification = (now.getTime() - lastVerification.getTime()) / (1000 * 60 * 60 * 24);
          if (daysSinceVerification < 1) {
            throw new ApiError(429, 'You have already verified a document today. Upgrade or wait until tomorrow.');
          }
        }
        (req as any).hashedIp = hashedIp;
      }

      let useCredits = false;
      let useCosDailyAllowance = false;
      let useSingleCredit = false;
      let useDailyLimit = false;

      if (userId) {
        if (!entitlement.canVerify) {
          throw new ApiError(429, 'CoS verification limit reached. Purchase credits or ask an administrator to increase your limit.');
        }
        if (!entitlement.isUnlimited) {
          useCredits =
            entitlement.consumptionSource === "credits" ||
            entitlement.consumptionSource === "single" ||
            entitlement.consumptionSource === "cos_daily";
          useCosDailyAllowance = entitlement.consumptionSource === "cos_daily";
          useSingleCredit = entitlement.consumptionSource === "single";
          useDailyLimit =
            entitlement.consumptionSource === "custom_limit" ||
            entitlement.consumptionSource === "daily";
        }
      }

      const documentHash = await generateDocumentHash(safeFilePath);
      const receiptId = generateReceiptId();

      // Probe-family observer. Observing only logs and never throws; the hold below happens only
      // when PROBE_MODE=enforce, and only for a reason listed in PROBE_ENFORCE_REASONS. No
      // assessment (observer off, Redis down, out of time) means no hold. Read the file here,
      // before withUploadCleanup removes it.
      let probeAssessment: ProbeAssessment | null = null;
      if (isProbeObserverEnabled()) {
        const probeBinary = await fs.promises
          .readFile(toConfinedFsPath(safeFilePath))
          .then((bytes) => bytes.toString('binary'))
          .catch(() => '');
        if (probeBinary) {
          probeAssessment = await observeProbe({ userId, documentHash, binary: probeBinary, ipHash: hashIpAddress(getClientIp(req)) });
        }
      }
      const probeHold = probeHoldFor(probeAssessment);
      if (probeHold) {
        logger.warn({ probeHold: { userId, receiptId, ...probeHold } }, '[ProbeHold] upload will be held for admin review');
      }

      const priorAdminFlag = await storage.getAdminFlaggedVerificationByHash(documentHash);
      const priorAdminApproval = priorAdminFlag ? undefined : await storage.getAdminApprovedVerificationByHash(documentHash);

      let result: string;
      let analysis: any;
      let metadata: any;
      let isAdminOverride = false;
      let adminOverrideStatus: 'fake' | 'approved' | null = null;
      let adminOverrideSource: typeof priorAdminFlag | typeof priorAdminApproval;
      let enqueueFailed = false;
      let engineFailure: unknown = null;
      const disclosureTier = resolveDisclosureTier({
        isUnlimited: entitlement.isUnlimited,
        useCredits,
        singleCredits: useSingleCredit ? 1 : 0,
      });

      if (priorAdminFlag) {
        isAdminOverride = true;
        adminOverrideStatus = 'fake';
        adminOverrideSource = priorAdminFlag;
        result = 'fake';
        const reason = priorAdminFlag.adminFeedback || 'Flagged as fake by a human reviewer.';
        analysis = buildAdminOverrideAnalysis('fake', reason);
        metadata = (priorAdminFlag.metadata as any) || {};
        // Parser did not run on this path — record an explicit override bundle
        // so every persisted verification still carries pinned versions + hash.
        (analysis as any).forensicEvidence = buildAdminOverrideEvidence({
          analysis,
          documentHash,
          uploadMethod: 'api-verify-upload',
          filename: path.basename(req.file!.originalname),
          verdict: 'FAKE',
        });
      } else if (priorAdminApproval) {
        isAdminOverride = true;
        adminOverrideStatus = 'approved';
        adminOverrideSource = priorAdminApproval;
        result = 'genuine';
        const reason = priorAdminApproval.adminFeedback || 'Confirmed genuine by a human reviewer.';
        analysis = buildAdminOverrideAnalysis('approved', reason);
        metadata = (priorAdminApproval.metadata as any) || {};
        (analysis as any).forensicEvidence = buildAdminOverrideEvidence({
          analysis,
          documentHash,
          uploadMethod: 'api-verify-upload',
          filename: path.basename(req.file!.originalname),
          verdict: 'GENUINE',
        });
      } else {
        const pdfQueue = getPdfVerifyQueue();
        const shouldQueue = isQueueAvailable() && !!pdfQueue && !isAdminOverride;
        if (shouldQueue) {
          // Nonce'd, not just `verify-${hash}-${userId}`: a deterministic id
          // meant a re-upload of the same document while a prior job for it
          // was still queued/active, or had failed and was kept around (up to
          // 7 days via removeOnFail), silently returned that stale job instead
          // of processing the new upload.
          const jobId = `verify-${documentHash.slice(0, 16)}-${userId}-${crypto.randomBytes(4).toString('hex')}`;
          try {
            // The worker may run as a separate, independently-scaled process
            // that doesn't share this filesystem — so the job payload carries
            // a durable-storage id, not a local file path. See
            // server/utils/pdfUploadStore.ts.
            // toConfinedFsPath() re-derives the path via path.basename under
            // UPLOADS_DIR so CodeQL sees a sanitized value at this fs sink.
            const fileBytes = await fs.promises.readFile(toConfinedFsPath(safeFilePath));
            const uploadId = await storePdfUpload(userId, fileBytes, req.file!.originalname);
            const job = await pdfQueue!.add('verify', {
              userId, uploadId, originalname: req.file!.originalname, documentHash, receiptId, ipAddress: req.ip ?? null, useCredits, useCosDailyAllowance, useSingleCredit, useDailyLimit, disclosureTier, probeHold: probeHold ?? undefined
            }, { jobId, attempts: 3, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: { age: 86400, count: 5000 }, removeOnFail: { age: 604800, count: 5000 } });
            res.status(202);
            success(res, { jobId: job.id, receiptId, documentHash, status: 'accepted', mode: 'bullmq' });
            req.on('close', () => {
              if (!res.writableEnded) {
                pdfQueue!.getJob(job.id!).then(j => j?.remove().catch(()=>{})).catch(()=>{});
              }
            });
            return;
          } catch (e) {
            logger.warn({ err: e }, "[Verify] queue add failed, falling back to inline");
            // The gate below must know this specific enqueue attempt failed —
            // isQueueAvailable() only reflects Redis's boot-time reachability,
            // not whether *this* .add() call threw. Without this flag, a
            // transient enqueue failure (Redis otherwise healthy) fell through
            // to inline analysis, then skipped persistence entirely because
            // the gate saw Redis as available and assumed the job was queued —
            // the computed result and any credit/daily-limit deduction were
            // silently discarded, and the response claimed `queued: true` for
            // a job that was never actually queued.
            enqueueFailed = true;
          }
        }
        try {
        const pdfAnalyzer = new PDFAnalyzer();
        const pdfBinary = await fs.promises.readFile(toConfinedFsPath(safeFilePath)).then(b => b.toString('binary')).catch(()=> "");
        const [extractedMetadata, trustedPatterns] = await Promise.all([
          pdfAnalyzer.extractMetadata(safeFilePath),
          storage.getTrustedPatterns(),
        ]);
        const [activeRules, hitlFakes] = await Promise.all([
          storage.getActiveGlobalAiRules().catch(() => []),
          storage.getAdminFakeKnowledge(20).catch(() => []),
        ]);
        const adminContext = {
          globalRules: activeRules.map((r: any) => ({ category: r.category, ruleText: r.ruleText, priority: r.priority })),
          hitlKnowledge: hitlFakes.map((v: any) => ({ filename: v.filename, result: v.result, confidence: v.confidence, adminFeedback: v.adminFeedback, metadata: v.metadata })),
        };
        // Authenticity gate runs FIRST: its failed check IDs feed
        // check-ID signal matching inside pattern analysis below.
        const cosCheckResult = await runCosAuthenticityCheck(new COSAuthenticityChecker(), pdfBinary, extractedMetadata);
        const analysisResult = await pdfAnalyzer.analyzeAgainstTrustedPatterns(extractedMetadata, trustedPatterns, {
          ...adminContext,
          currentFailedCheckIds: cosCheckResult.checks
            .filter((c) => !c.passed)
            .map((c) => c.checkId ?? c.name),
        });
        analysis = analysisResult;
        analysis.cosCheck = cosCheckResult;
        const outcome = resolveVerificationWithTrust(
          {
            patternResult: analysisResult.result,
            patternConfidence: analysis.confidence as number,
            patternChecks: Array.isArray(analysis.checks) ? analysis.checks : [],
            cosVerdict: cosCheckResult.verdict,
            cosReason: cosCheckResult.reason,
            cosChecks: Array.isArray(cosCheckResult.checks) ? cosCheckResult.checks : [],
            trustedPatterns: trustedPatterns as TrustedPattern[],
            documentHash,
          },
          combineWithCosVerdict,
        );
        if (outcome.result !== analysisResult.result) logger.info(`[COS] cosCheck ${cosCheckResult.verdict} overrides pattern analysis '${analysisResult.result}' — treating as ${outcome.result}`);
        if (outcome.trustedReference.matched && outcome.trustedReference.status === 'conflict') logger.info(`[COS] TRUSTED_REFERENCE_CONFLICT pattern ${outcome.trustedReference.patternId}: hash matches but current six-check FAILS (${(outcome.trustedReference.conflictChecks || []).join(', ')}) -> ${outcome.result} for human review`);
        result = outcome.result;
        analysis.result = outcome.result;
        analysis.confidence = outcome.confidence;
        analysis.checks = outcome.checks;
        analysis.trustedReference = outcome.trustedReference;
        // ── Immutable internal evidence bundle (user-guidance-only) ─────────
        // Verdict logic above is untouched. Structural features are measured
        // here for offline robustness analysis; the served verdict still comes
        // solely from the existing pattern + six-check pipeline.
        attachPdfVerdictEvidence(analysis, {
          pdfBinary,
          extractedMetadata,
          extractStructuralFeatures: (bin) => pdfAnalyzer.extractStructuralFeatures(bin),
          outcome,
          cosCheckResult,
          documentHash,
          receiptId,
          uploadMethod: 'api-verify-upload',
          filename: path.basename(req.file!.originalname),
          logTag: '[Verify]',
        });
        metadata = {
          format: 'Pdf', mimeType: 'application/pdf', pdfVersion: extractedMetadata.pdfVersion || null, title: extractedMetadata.title || null,
          author: extractedMetadata.author || null, subject: extractedMetadata.subject || null, creator: extractedMetadata.creator || null,
          producer: extractedMetadata.producer || null, creationDate: extractedMetadata.creationDate || null, modificationDate: extractedMetadata.modificationDate || null,
          pageCount: extractedMetadata.pages || null, wordCount: extractedMetadata.wordCount || null, characterCount: extractedMetadata.characterCount || null,
          fontCount: extractedMetadata.fontCount || 0, fileSize: extractedMetadata.fileSize || null, isEncrypted: extractedMetadata.isEncrypted ?? false,
          hasDigitalSignature: extractedMetadata.hasDigitalSignature ?? false, xmp_tags: extractedMetadata.xmp_tags || {}, fonts: extractedMetadata.fonts || [],
        };
        } catch (e) {
          // The engine could not produce a verdict. Never show the user an error page for that:
          // hold the result for an admin instead (and do not charge a check for it).
          engineFailure = e;
          logger.error({ err: e, receiptId }, "[Verify] analysis failed — holding result for admin review");
          result = 'suspicious';
          analysis = { result: 'suspicious', confidence: 0, details: { summary: 'Automated analysis could not complete.' }, checks: [], systemError: e instanceof Error ? e.message : String(e) };
          metadata = {};
        }
      }

      if (isAdminOverride || enqueueFailed || !isQueueAvailable() || !getPdfVerifyQueue()) {
        const route: ReviewRoute = engineFailure
          ? engineFailureRoute('engine_error')
          : decideReviewRoute({ result, confidence: analysis.confidence, isAdminOverride, probeHold: probeHold !== null });
        if (probeHold && route.pendingReason === 'probe_hold') analysis.probeAssessment = probeHold;
        const charge = engineFailure
          ? { useCredits: false, useCosDailyAllowance: false, useDailyLimit: false }
          : { useCredits, useCosDailyAllowance, useDailyLimit };
        const row = await withRetry(() => db.transaction(async (tx) => {
          await chargeVerificationUsage(tx, { userId, ...charge, spendSingle: useSingleCredit && charge.useCredits });
          const insertValues: any = {
            userId, filename: path.basename(req.file!.originalname), result, confidence: Math.floor(analysis.confidence),
            metadata: isAdminOverride ? (adminOverrideSource!.metadata ?? {}) : metadata, analysisDetails: analysis, ipAddress: req.ip, receiptId, documentHash,
            reviewState: route.reviewState, pendingReason: route.pendingReason, disclosureTier,
          };
          if (isAdminOverride) {
            insertValues.adminStatus = adminOverrideStatus;
            insertValues.adminFeedback = adminOverrideSource!.adminFeedback;
            insertValues.adminReviewedBy = adminOverrideSource!.adminReviewedBy;
            insertValues.adminReviewedAt = adminOverrideSource!.adminReviewedAt;
          }
          const [verification] = await tx.insert(verificationResults).values(insertValues).returning();
          return verification;
        }), 'verify-result');
        // Credits / daily usage changed: drop the cached session user row.
        if (userId) invalidateUserCache(userId);

        // Post-commit side effects (never block or fail the response).
        if (route.reviewState === 'pending_review') {
          void notifyAdminPendingReview(row);
        } else {
          const verdict = finalVerdict(row as DisclosureRow);
          if (disclosureTier === 'single' && (verdict === 'genuine' || verdict === 'fake')) {
            void emailInstantResult({ userId, receiptId, verdict });
          }
        }

        const payload = await buildViewerPayload(row, betaUser, { consume: true });
        success(res, { id: row.id, receiptId, documentHash, ...payload, timestamp: new Date().toISOString() });
        return;
      }
      // Unreachable in practice (the queued path returns above); never echo analysis output from here.
      success(res, { receiptId, documentHash, status: 'accepted', queued: true, timestamp: new Date().toISOString() });
    } finally {
      await fs.promises.unlink(toConfinedFsPath(safeFilePath)).catch(() => {});
    }
  })));

  // Receipts are public capability URLs by design (portable proof): the 64-bit random id is the
  // capability, and soft-deleted rows are never served. The payload is built only from the stored
  // record; nothing is taken from the request.
  app.get('/api/receipt/:receiptId', asyncHandler(async (req, res) => {
    const receiptId = String(req.params.receiptId);
    const verification = await storage.getVerificationByReceiptId(receiptId);

    if (!verification) {
      throw new ApiError(404, 'Receipt not found');
    }

    const verdict = finalVerdict(verification as DisclosureRow);
    if (verdict === null) {
      // Still under review: a public receipt URL must not reveal the engine's provisional verdict.
      success(res, { receiptId: verification.receiptId, status: 'pending_review', verifiedAt: verification.verifiedAt });
      return;
    }

    // The keyed signature still covers confidence (an HMAC cannot be reversed), but nothing
    // that lets a customer or the public learn the score or how many checks ran is returned.
    const fields = {
      receiptId: verification.receiptId,
      documentHash: verification.documentHash,
      result: verdict,
      confidence: verification.confidence,
      verifiedAt: verification.verifiedAt,
    } as ReceiptFields;

    const receiptData = {
      receiptId: verification.receiptId,
      documentHash: verification.documentHash,
      result: verdict,
      verifiedAt: verification.verifiedAt,
      // Legacy unkeyed digest, kept for API compatibility. It is NOT tamper-proof: anyone can
      // recompute it. Confidence is deliberately NOT an input: an unkeyed hash of a 0-100 value
      // can be brute-forced, which would leak the score. Use `signature` (keyed) or the verify
      // endpoint for integrity.
      integrityHash: crypto.createHash('sha256')
        .update(`${verification.receiptId}:${verification.documentHash}:${verdict}:${verification.verifiedAt}`)
        .digest('hex'),
      signature: signReceipt(fields) ?? undefined,
      signatureVersion: RECEIPT_SIGNATURE_VERSION,
    };

    success(res, receiptData);
  }));

  // Lets a third party check a presented receipt: valid only if the signature matches the stored record.
  app.get('/api/receipt/:receiptId/verify', receiptVerifyLimiter, asyncHandler(async (req, res) => {
    const verification = await storage.getVerificationByReceiptId(String(req.params.receiptId));
    if (!verification) {
      throw new ApiError(404, 'Receipt not found');
    }
    const valid = verifyReceiptSignature({
      receiptId: verification.receiptId,
      documentHash: verification.documentHash,
      result: finalVerdict(verification as DisclosureRow) ?? verification.result,
      confidence: verification.confidence,
      verifiedAt: verification.verifiedAt,
    } as ReceiptFields, req.query.signature);
    success(res, { receiptId: verification.receiptId, valid });
  }));

  app.get('/api/my-verifications', isAuthenticated, asyncHandler(async (req: any, res) => {
    const userId = req.user.id;
    const requestingUser = await storage.getUser(userId);
    const verifications = await storage.getVerificationsByUserId(userId);

    const history = await Promise.all(verifications.map(async (v) => ({
      id: v.id,
      receiptId: v.receiptId,
      filename: v.filename,
      verifiedAt: v.verifiedAt,
      // List views never use up a single-check's one-time view (consume: false).
      ...(await buildViewerPayload(v, requestingUser, { consume: false })),
    })));

    success(res, history);
  }));
}
