# COS Check — Metadata Inspector (MIS) Architecture

**Status:** Shipped (Open-Source Baseline + Private Microservice Adapter)  
**Entry Points:** `POST /api/verify`, `POST /api/admin/trusted-patterns`, BullMQ `pdfVerifyWorker`

---

## Overview

The Metadata Inspector (MIS) audits incoming PDF documents for structural, timestamp, and XMP metadata consistency.

CheckByAI uses a **split open-core architecture** for document authenticity verification:

1. **Open-Source Structural & XMP Baseline (`server/services/cosAuthenticityChecker.ts`):**
   - Runs automatically in local development, CI, and self-hosted open-source installs when `FORENSIC_ENGINE_URL` is unset.
   - Executes 8 vendor-neutral PDF & XMP integrity checks (`%PDF-` magic header, PDF specification version, extractable text layer, producer integrity / consumer-editor detection, `CreationDate` validity, embedded XMP presence, timezone-aware Info/XMP timestamp matching, and `MetadataDate` chronology).
2. **Private Forensic Microservice Adapter (`FORENSIC_ENGINE_URL` + `FORENSIC_ENGINE_API_KEY`):**
   - When `FORENSIC_ENGINE_URL` is configured, `runCosAuthenticityCheck()` delegates screening over HTTPS (`POST /v1/cos-check` with Bearer authentication) to an out-of-tree private forensic service.
   - Keeping agency-specific profile heuristics out of the public repository prevents fraudsters from using open-source code as an evasion blueprint.

---

## Type Contract (`shared/mis-types.ts`)

Both the built-in open-source baseline and any remote private forensic service return the `COSCheckResult` schema:

```typescript
export type COSVerdict = 'GENUINE' | 'EDITED';

export interface COSCheckResult {
  verdict: COSVerdict;
  reason: string | null;
  checks: COSCheck[];
  xmpTags: COSXmpTags;
  pdfProperties: COSPdfProperties;
  docStats: COSDocStats;
  forensic: COSForensic;
}
```

Customer-facing responses enforce tier-appropriate result disclosure (`server/utils/resultDisclosure.ts`), keeping internal check identifiers, raw XMP fields, and reviewer notes restricted to authorized administrators.
