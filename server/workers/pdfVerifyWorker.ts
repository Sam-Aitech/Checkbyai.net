import * as fs from "node:fs";
import * as path from "node:path";
import * as tmp from "tmp";
import type { Job } from "bullmq";
import { db } from "../db";
import { verificationResults, type TrustedPattern } from "@shared/schema";
import { storage } from "../storage";
import { PDFAnalyzer } from "../services/pdfAnalyzer";
import { COSAuthenticityChecker, runCosAuthenticityCheck } from "../services/cosAuthenticityChecker";
import { combineWithCosVerdict } from "../utils/cosVerdictCombiner";
import { resolveVerificationWithTrust } from "../utils/trustedReference";
import {
  attachPdfVerdictEvidence,
  buildAdminOverrideEvidence,
  chargeVerificationUsage,
} from "../services/verificationShared";
import { withRetry } from "../utils/dbRetry";
import { invalidateUserCache } from "../utils/userCache";
import { emitToUser } from "../services/socketGateway";
import { logger } from "../utils/logger";
import { fetchPdfUpload, deletePdfUpload } from "../utils/pdfUploadStore";
import { decideReviewRoute, engineFailureRoute, isDisclosureTier, type DisclosureTier, type ReviewRoute } from "../services/reviewRouting";
import type { ProbeHoldInfo } from "../services/probeDetector";
import { finalVerdict, type DisclosureRow } from "../utils/resultDisclosure";
import { notifyAdminPendingReview, emailInstantResult } from "../services/reviewNotifications";

export interface PdfVerifyJobData {
  userId: string;
  uploadId: string;
  originalname: string;
  documentHash: string;
  receiptId: string;
  ipAddress: string | null;
  useCredits: boolean;
  /** True when a paid monthly CoS allowance is the selected credit source. */
  useCosDailyAllowance?: boolean;
  /** True only when entitlement resolution selected a one-off single-check credit. */
  useSingleCredit?: boolean;
  useDailyLimit: boolean;
  /** Fixed by the route when the job is queued; absent on jobs enqueued before this field existed. */
  disclosureTier?: DisclosureTier;
  /** Set by the route when the probe detector flagged this upload in enforce mode; absent otherwise and on older jobs. */
  probeHold?: ProbeHoldInfo;
}

function buildAdminOverrideAnalysis(status: 'fake' | 'approved', reason: string) {
  const isFake = status === 'fake';
  return {
    result: isFake ? 'fake' : 'genuine',
    confidence: 99,
    details: { summary: `This document was previously reviewed by an administrator and confirmed ${isFake ? 'fake' : 'genuine'}. ${reason}` },
    checks: [{ name: 'Admin Human Review Override', passed: !isFake, severity: isFake ? 'critical' : 'info', message: reason }],
  };
}

export async function processPdfVerifyJob(job: Job<PdfVerifyJobData>): Promise<{ verificationId: number; receiptId: string; result: string }> {
  const {
    userId,
    uploadId,
    originalname,
    documentHash,
    receiptId,
    ipAddress,
    useCredits,
    useCosDailyAllowance = false,
    useDailyLimit,
  } = job.data;
  const disclosureTier: DisclosureTier = isDisclosureTier(job.data.disclosureTier) ? job.data.disclosureTier : 'standard';
  // Older queued jobs do not carry this field; preserve their original tier-based
  // charge behavior while new jobs use the explicit entitlement source.
  const useSingleCredit =
    job.data.useSingleCredit ?? (disclosureTier === 'single' && useCredits);
  await job.updateProgress(5);

  // A stalled/redelivered BullMQ job (e.g. the worker's Redis lock expired
  // mid-run and another worker picked the job back up) can re-run this
  // processor after a prior attempt already committed successfully.
  // receiptId is unique in verification_results, so a blind re-run would hit
  // a constraint violation on the insert below and the job would end up
  // permanently "failed" despite having actually succeeded once already.
  // Short-circuit instead: if the result already exists, this attempt is a
  // no-op duplicate.
  const existing = await storage.getVerificationByReceiptId(receiptId);
  if (existing) {
    await deletePdfUpload(uploadId);
    await job.updateProgress(100);
    return { verificationId: existing.id, receiptId, result: existing.result };
  }

  const maxAttempts = job.opts.attempts ?? 1;
  const isLastAttempt = job.attemptsMade + 1 >= maxAttempts;
  // tmp.fileSync() (rather than a hand-built os.tmpdir() path) creates the
  // file atomically with the O_EXCL flag and restrictive 0600 permissions in
  // one syscall, closing both the symlink-race and other-users-can-read
  // classes of "insecure temporary file" — a manually constructed path can't
  // guarantee either regardless of how random the filename is.
  const scratchFile = tmp.fileSync({ postfix: '.pdf' });
  const scratchPath = scratchFile.name;

  let result: string = "genuine";
  let analysis: any = null;
  let metadata: any = null;
  let isAdminOverride = false;
  let adminOverrideStatus: string | null = null;
  let adminOverrideSource: any = null;

  try {
    const upload = await fetchPdfUpload(uploadId);
    if (!upload) {
      throw new Error(`PDF upload ${uploadId} not found — already consumed or expired`);
    }
    await fs.promises.writeFile(scratchPath, upload.fileBytes);

    const priorFlag = await storage.getAdminFlaggedVerificationByHash(documentHash);
    const priorApproval = priorFlag ? undefined : await storage.getAdminApprovedVerificationByHash(documentHash);

    if (priorFlag) {
      isAdminOverride = true;
      adminOverrideStatus = 'fake';
      adminOverrideSource = priorFlag;
      result = 'fake';
      analysis = buildAdminOverrideAnalysis('fake', priorFlag.adminFeedback || 'Flagged as fake by a human reviewer.');
      metadata = (priorFlag.metadata as any) || {};
      (analysis as any).forensicEvidence = buildAdminOverrideEvidence({
        analysis,
        documentHash,
        uploadMethod: 'bullmq-worker',
        filename: path.basename(originalname),
        verdict: 'FAKE',
      });
    } else if (priorApproval) {
      isAdminOverride = true;
      adminOverrideStatus = 'approved';
      adminOverrideSource = priorApproval;
      result = 'genuine';
      analysis = buildAdminOverrideAnalysis('approved', priorApproval.adminFeedback || 'Confirmed genuine by a human reviewer.');
      metadata = (priorApproval.metadata as any) || {};
      (analysis as any).forensicEvidence = buildAdminOverrideEvidence({
        analysis,
        documentHash,
        uploadMethod: 'bullmq-worker',
        filename: path.basename(originalname),
        verdict: 'GENUINE',
      });
    } else {
      await job.updateProgress(10);
      const pdfAnalyzer = new PDFAnalyzer();
      const pdfBinary = upload.fileBytes.toString('binary');
      await job.updateProgress(20);

      const [extractedMetadata, trustedPatterns] = await Promise.all([
        pdfAnalyzer.extractMetadata(scratchPath),
        storage.getTrustedPatterns(),
      ]);
      await job.updateProgress(60);
      const [activeRules, hitlFakes] = await Promise.all([
        storage.getActiveGlobalAiRules().catch(() => []),
        storage.getAdminFakeKnowledge(20).catch(() => []),
      ]);
      const adminContext = {
        globalRules: (activeRules as any[]).map((r: any) => ({ category: r.category, ruleText: r.ruleText, priority: r.priority })),
        hitlKnowledge: (hitlFakes as any[]).map((v: any) => ({ filename: v.filename, result: v.result, confidence: v.confidence, adminFeedback: v.adminFeedback, metadata: v.metadata })),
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
      (analysis as any).cosCheck = cosCheckResult;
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
      if (outcome.result !== analysisResult.result) {
        logger.info(`[PDFWorker] cosCheck ${cosCheckResult.verdict} overrides '${analysisResult.result}' -> ${outcome.result}`);
      }
      if (outcome.trustedReference.matched && outcome.trustedReference.status === 'conflict') {
        logger.info(`[PDFWorker] TRUSTED_REFERENCE_CONFLICT pattern ${outcome.trustedReference.patternId}: hash matches but current six-check FAILS (${(outcome.trustedReference.conflictChecks || []).join(', ')}) -> ${outcome.result} for human review`);
      }
      result = outcome.result;
      analysis.result = outcome.result;
      analysis.confidence = outcome.confidence;
      analysis.checks = outcome.checks;
      (analysis as any).trustedReference = outcome.trustedReference;
      // Immutable internal evidence bundle — verdict logic above untouched.
      attachPdfVerdictEvidence(analysis, {
        pdfBinary,
        extractedMetadata,
        extractStructuralFeatures: (bin) => pdfAnalyzer.extractStructuralFeatures(bin),
        outcome,
        cosCheckResult,
        documentHash,
        receiptId,
        uploadMethod: 'bullmq-worker',
        filename: path.basename(originalname),
        logTag: '[PDFWorker]',
      });
      metadata = {
        format: 'Pdf',
        mimeType: 'application/pdf',
        pdfVersion: extractedMetadata.pdfVersion || null,
        title: extractedMetadata.title || null,
        author: extractedMetadata.author || null,
        subject: extractedMetadata.subject || null,
        creator: extractedMetadata.creator || null,
        producer: extractedMetadata.producer || null,
        creationDate: extractedMetadata.creationDate || null,
        modificationDate: extractedMetadata.modificationDate || null,
        pageCount: extractedMetadata.pages || null,
        wordCount: extractedMetadata.wordCount || null,
        characterCount: extractedMetadata.characterCount || null,
        fontCount: extractedMetadata.fontCount || 0,
        fileSize: extractedMetadata.fileSize || null,
        isEncrypted: extractedMetadata.isEncrypted ?? false,
        hasDigitalSignature: extractedMetadata.hasDigitalSignature ?? false,
        xmp_tags: extractedMetadata.xmp_tags || {},
        fonts: extractedMetadata.fonts || [],
      };
    }

    await job.updateProgress(85);
    const probeHold = job.data.probeHold ?? null;
    const route: ReviewRoute = decideReviewRoute({ result, confidence: analysis.confidence, isAdminOverride, probeHold: probeHold !== null });
    if (probeHold && route.pendingReason === 'probe_hold') analysis.probeAssessment = probeHold;
    const row = await withRetry(() => db.transaction(async (tx) => {
      await chargeVerificationUsage(tx, {
        userId,
        useCredits,
        useCosDailyAllowance,
        spendSingle: useSingleCredit,
        useDailyLimit,
      });
      const insertValues: any = {
        userId,
        filename: path.basename(originalname),
        result,
        confidence: Math.floor(analysis.confidence),
        metadata: isAdminOverride ? (adminOverrideSource!.metadata ?? {}) : metadata,
        analysisDetails: analysis,
        ipAddress: ipAddress,
        receiptId,
        documentHash,
        reviewState: route.reviewState,
        pendingReason: route.pendingReason,
        disclosureTier,
      };
      if (isAdminOverride) {
        insertValues.adminStatus = adminOverrideStatus;
        insertValues.adminFeedback = adminOverrideSource!.adminFeedback;
        insertValues.adminReviewedBy = adminOverrideSource!.adminReviewedBy;
        insertValues.adminReviewedAt = adminOverrideSource!.adminReviewedAt;
      }
      const [verification] = await tx.insert(verificationResults).values(insertValues).returning();
      return verification;
    }), 'pdf-verify-worker');
    // Credits / daily usage changed: drop the cached session user row.
    if (userId) invalidateUserCache(userId);

    await job.updateProgress(100);
    announceCompletion(job.id, userId, row);
    // Post-commit side effects (best effort, never fail the job).
    if (route.reviewState === 'pending_review') {
      void notifyAdminPendingReview(row);
    } else {
      const verdict = finalVerdict(row as DisclosureRow);
      if (disclosureTier === 'single' && (verdict === 'genuine' || verdict === 'fake')) {
        void emailInstantResult({ userId, receiptId, verdict });
      }
    }
    // Success: the durable upload row is no longer needed by anyone.
    await deletePdfUpload(uploadId);
    return { verificationId: row.id, receiptId, result: row.result };
  } catch (err) {
    // Only delete the durable upload row on the job's last allowed attempt —
    // an earlier attempt's failure may be transient, and a retry (possibly
    // picked up by a different worker instance) still needs to fetch these
    // bytes. See PdfVerifyJobData/pdfUploadStore.ts for the durable-handoff
    // rationale.
    if (isLastAttempt) {
      await deletePdfUpload(uploadId);
      // Out of retries: do not strand the customer on an error. Record a pending result,
      // tell the admin, and let the user see the "please wait" state instead.
      try {
        const held = await holdForAdminReview(job, err, disclosureTier);
        return held;
      } catch (holdErr) {
        logger.error({ err: holdErr, receiptId }, '[PDFWorker] could not record engine failure for admin review');
      }
    }
    throw err;
  } finally {
    // The scratch file is disposable and re-creatable from the durable row
    // on any retry, so it's always safe to clean up after every attempt.
    // removeCallback() also closes the fd tmp.fileSync() opened.
    try { scratchFile.removeCallback(); } catch { /* already gone */ }
  }
}

/**
 * Socket payload carries no verdict: the page re-reads the shaped result from the
 * API, so a provisional verdict (or one hidden for the user's tier) never rides the socket.
 */
function announceCompletion(jobId: string | undefined, userId: string, row: { id: number; receiptId: string | null; documentHash: string | null; reviewState: string | null }): void {
  const payload = { verificationId: row.id, receiptId: row.receiptId, documentHash: row.documentHash, reviewState: row.reviewState };
  try { emitToUser(userId, "VERIFICATION_COMPLETE", payload); } catch { /* socket gateway optional */ }
  try { emitToUser(userId, "VERIFICATION_PROGRESS", { jobId, progress: 100, status: "completed", ...payload }); } catch { /* socket gateway optional */ }
}

/** Persists a pending (engine_error) row for a job that exhausted its retries. No check is charged. */
async function holdForAdminReview(
  job: Job<PdfVerifyJobData>,
  cause: unknown,
  disclosureTier: DisclosureTier,
): Promise<{ verificationId: number; receiptId: string; result: string }> {
  const { userId, originalname, documentHash, receiptId, ipAddress } = job.data;
  const route = engineFailureRoute('engine_error');
  const [row] = await db.insert(verificationResults).values({
    userId,
    filename: path.basename(originalname),
    result: 'suspicious',
    confidence: 0,
    metadata: {},
    analysisDetails: {
      result: 'suspicious',
      confidence: 0,
      details: { summary: 'Automated analysis could not complete.' },
      checks: [],
      systemError: cause instanceof Error ? cause.message : String(cause),
    },
    ipAddress,
    receiptId,
    documentHash,
    reviewState: route.reviewState,
    pendingReason: route.pendingReason,
    disclosureTier,
  }).returning();
  announceCompletion(job.id, userId, row);
  void notifyAdminPendingReview(row);
  return { verificationId: row.id, receiptId, result: row.result };
}
