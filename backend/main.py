from fastapi import FastAPI, File, UploadFile, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from pypdf import PdfReader
from lxml import etree
import hmac
import io
import logging
import os
import tempfile
import time
from typing import Dict, Any
import hashlib
from functools import lru_cache
from datetime import datetime, timedelta

from cos_verifier import COSVerifier
from ai_engine import AIEngine
from job_scraper import router as job_scraper_router
from enrichment_router import router as enrichment_router

logger = logging.getLogger("checkbyai.sidecar")

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB hard cap matching Node uploadGuard
PUBLIC_HEALTH_PATHS = {"/health", "/api/health"}

# Performance-optimized FastAPI app
app = FastAPI(
    title="COS Verifier API",
    description="High-performance AI-powered Certificate of Sponsorship verification system",
    version="2.0.0",
    docs_url="/docs" if os.getenv("NODE_ENV") == "development" else None,
    redoc_url=None,
)


class InternalAuthMiddleware(BaseHTTPMiddleware):
    """
    Enforces shared-secret authentication on all sidecar endpoints except
    /health and /api/health. Fails closed (503) in production if
    PYTHON_SIDECAR_SECRET is not configured.
    """

    async def dispatch(self, request, call_next):
        if request.url.path in PUBLIC_HEALTH_PATHS or request.method == "OPTIONS":
            return await call_next(request)

        expected = os.getenv("PYTHON_SIDECAR_SECRET", "").strip()
        is_production = os.getenv("NODE_ENV") == "production"

        if is_production and not expected:
            return JSONResponse(
                status_code=503,
                content={"detail": "Sidecar authentication is not configured."},
            )

        if expected:
            provided = request.headers.get("x-internal-secret", "").strip()
            if not provided:
                auth_header = request.headers.get("authorization", "")
                if auth_header.startswith("Bearer "):
                    provided = auth_header[7:].strip()

            if not provided or not hmac.compare_digest(
                provided.encode("utf-8"), expected.encode("utf-8")
            ):
                return JSONResponse(
                    status_code=401,
                    content={"detail": "Unauthorized"},
                )

        return await call_next(request)


class PerformanceMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        start_time = time.time()
        response = await call_next(request)
        process_time = time.time() - start_time
        response.headers["X-Process-Time"] = str(process_time)
        response.headers["X-Timestamp"] = str(datetime.now().isoformat())
        return response


app.add_middleware(PerformanceMiddleware)
app.add_middleware(InternalAuthMiddleware)
app.add_middleware(GZipMiddleware, minimum_size=1000)
ALLOWED_ORIGINS = [
    o.strip()
    for o in os.getenv("ALLOWED_ORIGINS", "http://localhost:5000").split(",")
    if o.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["POST", "GET"],
    allow_headers=["Content-Type", "Authorization", "X-Internal-Secret"],
)

# Register job scraper routes (POST /api/scrape-jobs)
app.include_router(job_scraper_router)

# Register Pro enrichment routes (POST /api/v1/enrich/companies-house, /licence-history)
app.include_router(enrichment_router)


# The proprietary engine contract (COSVerifier/AIEngine) raises
# NotImplementedError in this distribution — see cos_verifier.py /
# ai_engine.py and docs/API_CONTRACT.md. The local metadata-comparison
# engine below (extract_pdf_metadata + compare_with_trusted) is the
# built-in fallback used by every endpoint in this file.

@lru_cache(maxsize=1)
def get_cos_verifier():
    return COSVerifier()


@lru_cache(maxsize=1)
def get_ai_engine():
    return AIEngine()


cos_verifier = get_cos_verifier()
ai_engine = get_ai_engine()


class PerformanceDatabase:
    def __init__(self):
        self.trusted_patterns = []
        self.submitted_documents = {}
        self.verification_results = {}
        self.pattern_index = {}
        self.stats_cache = None
        self.cache_timestamp = None
        self.cache_ttl = 60

    def add_trusted_pattern(self, pattern):
        self.trusted_patterns.append(pattern)
        self.pattern_index[pattern.pattern_hash] = pattern
        self.invalidate_cache()

    def get_trusted_patterns(self):
        return self.trusted_patterns

    def find_pattern_by_hash(self, pattern_hash):
        return self.pattern_index.get(pattern_hash)

    def add_verification_result(self, doc_id, result):
        self.verification_results[doc_id] = {
            **result,
            "timestamp": datetime.now().isoformat(),
            "processing_time": getattr(result, "processing_time", 0),
        }
        self.invalidate_cache()

    def get_stats(self):
        if (
            self.stats_cache
            and self.cache_timestamp
            and datetime.now() - self.cache_timestamp < timedelta(seconds=self.cache_ttl)
        ):
            return self.stats_cache

        total_results = len(self.verification_results)
        completed = len(
            [r for r in self.verification_results.values() if r.get("type") is not None]
        )
        stats = {
            "trustedPatterns": len(self.trusted_patterns),
            "verificationsToday": len(
                [
                    r
                    for r in self.verification_results.values()
                    if r.get("timestamp", "").startswith(
                        datetime.now().strftime("%Y-%m-%d")
                    )
                ]
            ),
            "suspiciousDocs": len(
                [
                    r
                    for r in self.verification_results.values()
                    if r.get("type") in ["Edited", "Fake"]
                ]
            ),
            "successRate": f"{round(completed / total_results * 100, 1)}%"
            if total_results
            else "0%",
        }

        self.stats_cache = stats
        self.cache_timestamp = datetime.now()
        return stats

    def invalidate_cache(self):
        self.stats_cache = None
        self.cache_timestamp = None


db = PerformanceDatabase()

KEY_METADATA_FIELDS = [
    "dc:date",
    "dc:language",
    "pdf:Producer",
    "xmp:CreateDate",
    "xmp:CreatorTool",
    "xmp:MetadataDate",
]


class TrustedPattern:
    def __init__(self, id: int, filename: str, metadata: dict):
        self.id = id
        self.filename = filename
        self.metadata = metadata
        self.pattern_hash = self.generate_pattern_hash(metadata)

    def generate_pattern_hash(self, metadata: dict) -> str:
        hash_string = ""
        for field in KEY_METADATA_FIELDS:
            if field in metadata and metadata[field] is not None:
                hash_string += f"{field}:{metadata[field]}|"
        return hashlib.sha256(hash_string.encode("utf-8")).hexdigest()


@app.get("/health")
@app.get("/api/health")
async def health_check():
    """Health check endpoint (Node probes both /health and /api/health)."""
    return {"status": "healthy", "message": "COS Verification System is running"}


@app.get("/api/stats")
async def get_stats():
    """Get cached system statistics."""
    return JSONResponse(
        content=db.get_stats(),
        headers={
            "Cache-Control": "private, max-age=30",
            "X-Cache-Source": "performance-db",
        },
    )


@app.get("/api/trusted-patterns")
async def get_trusted_patterns():
    """Get all trusted patterns."""
    patterns = [
        {
            "id": pattern.id,
            "filename": pattern.filename,
            "metadata": pattern.metadata,
            "uploaded_at": "2025-01-04T00:00:00Z",
            "status": "active",
        }
        for pattern in db.get_trusted_patterns()
    ]

    return JSONResponse(
        content=patterns,
        headers={
            "Cache-Control": "private, max-age=60",
            "X-Total-Patterns": str(len(patterns)),
        },
    )


async def _read_bounded_upload(file: UploadFile) -> bytes:
    """Read up to MAX_UPLOAD_BYTES, rejecting empty or oversized uploads."""
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds maximum allowed size of {MAX_UPLOAD_BYTES // (1024 * 1024)}MB",
        )
    if not data:
        raise HTTPException(status_code=422, detail="Unreadable PDF: empty upload")
    return data


def _write_atomic_temp_pdf(pdf_data: bytes) -> str:
    """Write PDF bytes to a unique, atomically created 0600 temporary file."""
    temp_dir = os.getenv("TEMP_DIR") or tempfile.gettempdir()
    with tempfile.NamedTemporaryFile(
        mode="wb", suffix=".pdf", prefix="cos_", dir=temp_dir, delete=False
    ) as tmp:
        tmp.write(pdf_data)
        return tmp.name


def _parse_xmp_bytes(xmp_bytes: bytes) -> Dict[str, str]:
    """Safely parse XMP XML metadata without XXE / network entity resolution."""
    out: Dict[str, str] = {}
    if not xmp_bytes:
        return out
    try:
        parser = etree.XMLParser(resolve_entities=False, no_network=True, recover=True)
        root = etree.fromstring(xmp_bytes, parser=parser)
        if root is None:
            return out

        ns_map = {
            "http://purl.org/dc/elements/1.1/": "dc",
            "http://ns.adobe.com/pdf/1.3/": "pdf",
            "http://ns.adobe.com/xap/1.0/": "xmp",
        }

        for elem in root.iter():
            if not isinstance(elem.tag, str):
                continue
            # Handle attribute form on rdf:Description as well as element tags
            for attr_k, attr_v in elem.attrib.items():
                if attr_k.startswith("{"):
                    uri, local = attr_k[1:].split("}", 1)
                    prefix = ns_map.get(uri)
                    if prefix and attr_v.strip():
                        out.setdefault(f"{prefix}:{local}", attr_v.strip())

            if elem.tag.startswith("{"):
                uri, local = elem.tag[1:].split("}", 1)
                prefix = ns_map.get(uri)
                if prefix:
                    # Extract direct text or nested rdf:li text
                    texts = [t.strip() for t in elem.itertext() if t and t.strip()]
                    if texts:
                        out.setdefault(f"{prefix}:{local}", texts[0])
    except Exception:
        pass
    return out


def extract_pdf_metadata(pdf_path: str) -> Dict[str, Any]:
    """
    Extract PDF Info and XMP metadata from memory using permissive pypdf (BSD-3-Clause).
    Reads bytes into memory before parsing so no OS file handle can leak on error.
    """
    try:
        with open(pdf_path, "rb") as f:
            data = f.read()

        stripped = data.lstrip()
        if not stripped.startswith(b"%PDF-"):
            raise ValueError("Missing %PDF- header")

        reader = PdfReader(io.BytesIO(data), strict=False)
        page_count = len(reader.pages)
        if page_count < 1:
            raise ValueError("PDF contains no readable pages")

        info = reader.metadata or {}
        producer = str(info.get("/Producer", "") or "")
        creator = str(info.get("/Creator", "") or "")
        title = str(info.get("/Title", "") or "")
        author = str(info.get("/Author", "") or "")
        subject = str(info.get("/Subject", "") or "")
        creation_date = str(info.get("/CreationDate", "") or "")
        mod_date = str(info.get("/ModDate", "") or "")

        xmp_fields: Dict[str, str] = {}
        try:
            root_obj = reader.trailer.get("/Root")
            if root_obj is not None:
                root_resolved = root_obj.get_object()
                meta_stream = root_resolved.get("/Metadata")
                if meta_stream is not None:
                    raw_xmp = meta_stream.get_object().get_data()
                    if isinstance(raw_xmp, bytes):
                        xmp_fields = _parse_xmp_bytes(raw_xmp)
        except Exception:
            pass

        result: Dict[str, Any] = {
            "format": f"PDF {reader.pdf_header.replace('%PDF-', '').strip() or '1.4'}",
            "title": title,
            "author": author,
            "subject": subject,
            "creator": creator,
            "producer": producer,
            "creationDate": creation_date,
            "modDate": mod_date,
            "pages": page_count,
        }

        # Populate normalized XMP comparison keys (XMP takes precedence over /Info)
        if xmp_fields.get("dc:date") or creation_date:
            result["dc:date"] = xmp_fields.get("dc:date") or creation_date
        if xmp_fields.get("dc:language"):
            result["dc:language"] = xmp_fields["dc:language"]
        if xmp_fields.get("pdf:Producer") or producer:
            result["pdf:Producer"] = xmp_fields.get("pdf:Producer") or producer
        if xmp_fields.get("xmp:CreateDate") or creation_date:
            result["xmp:CreateDate"] = xmp_fields.get("xmp:CreateDate") or creation_date
        if xmp_fields.get("xmp:CreatorTool") or creator:
            result["xmp:CreatorTool"] = xmp_fields.get("xmp:CreatorTool") or creator
        if xmp_fields.get("xmp:MetadataDate") or mod_date or creation_date:
            result["xmp:MetadataDate"] = (
                xmp_fields.get("xmp:MetadataDate") or mod_date or creation_date
            )

        return result
    except Exception as e:
        raise ValueError(f"Error extracting metadata: {e}") from e


@app.post("/api/admin/upload-pattern")
async def upload_trusted(file: UploadFile = File(...)):
    """Endpoint for internal admin service to upload trusted COS patterns."""
    try:
        pdf_data = await _read_bounded_upload(file)
        temp_path = _write_atomic_temp_pdf(pdf_data)
        try:
            metadata = extract_pdf_metadata(temp_path)
        finally:
            try:
                os.remove(temp_path)
            except OSError:
                pass

        safe_name = os.path.basename(file.filename or "unknown")
        pattern_id = len(db.get_trusted_patterns()) + 1
        pattern = TrustedPattern(pattern_id, safe_name, metadata)
        db.add_trusted_pattern(pattern)

        return {"message": "Trusted pattern added successfully", "pattern_id": pattern_id}

    except HTTPException:
        raise
    except ValueError:
        raise HTTPException(status_code=422, detail="Unreadable or invalid PDF file")
    except Exception:
        logger.exception("Error processing uploaded pattern PDF")
        raise HTTPException(status_code=500, detail="Error processing file")


@app.post("/api/verify")
async def verify_cos(file: UploadFile = File(...)):
    """Verify a COS document against trusted patterns."""
    try:
        pdf_data = await _read_bounded_upload(file)

        if not db.get_trusted_patterns():
            return {
                "result": "fake",
                "confidence": 0.15,
                "mismatchedFields": ["pdf:Producer", "xmp:CreatorTool"],
                "details": {
                    "analysis": "No trusted patterns available for comparison"
                },
            }

        temp_path = _write_atomic_temp_pdf(pdf_data)
        try:
            metadata = extract_pdf_metadata(temp_path)
        except ValueError:
            raise HTTPException(status_code=422, detail="Unreadable or invalid PDF file")
        finally:
            try:
                os.remove(temp_path)
            except OSError:
                pass

        result = compare_with_trusted(metadata)

        safe_name = os.path.basename(file.filename or "unknown")
        submission_id = len(db.submitted_documents) + 1
        db.submitted_documents[submission_id] = {
            "filename": safe_name,
            "metadata": metadata,
        }

        result_id = len(db.verification_results) + 1
        result_with_id = {
            "cos_id": submission_id,
            **result,
        }
        db.add_verification_result(result_id, result_with_id)

        return {
            "id": result_id,
            "result": result["type"].lower(),
            "confidence": result["confidence"],
            "details": {
                "metadata": metadata,
                "patternMatching": result.get("pattern_matching", {}),
                "metadataVerification": result.get("metadata_verification", {}),
                "vectorSimilarity": result.get("vector_similarity", 0.0),
            },
            "mismatchedFields": result.get("mismatched_fields", []),
        }

    except HTTPException:
        raise
    except Exception:
        logger.exception("Error verifying PDF")
        raise HTTPException(status_code=500, detail="Verification error")


def compare_with_trusted(extracted_metadata: dict) -> dict:
    """Compare extracted metadata with trusted patterns."""
    best_match_score = 0.0
    mismatched_fields = []

    extracted_hash = ""
    for field in KEY_METADATA_FIELDS:
        if field in extracted_metadata and extracted_metadata[field] is not None:
            extracted_hash += f"{field}:{extracted_metadata[field]}|"

    extracted_hash = hashlib.sha256(extracted_hash.encode("utf-8")).hexdigest()

    for pattern in db.get_trusted_patterns():
        if pattern.pattern_hash == extracted_hash:
            return {
                "type": "Genuine",
                "confidence": 0.98,
                "mismatched_fields": [],
            }

    for pattern in db.get_trusted_patterns():
        match_count = 0
        total_fields = len(KEY_METADATA_FIELDS)

        for field in KEY_METADATA_FIELDS:
            if field in extracted_metadata and field in pattern.metadata:
                if extracted_metadata[field] == pattern.metadata[field]:
                    match_count += 1
                elif field not in mismatched_fields:
                    mismatched_fields.append(field)

        score = match_count / total_fields
        if score > best_match_score:
            best_match_score = score

    if best_match_score >= 0.8:
        result_type = "Genuine"
    elif best_match_score >= 0.5:
        result_type = "Edited"
    else:
        result_type = "Fake"

    return {
        "type": result_type,
        "confidence": best_match_score,
        "mismatched_fields": mismatched_fields,
    }


if __name__ == "__main__":
    import uvicorn

    host = os.getenv("PYTHON_BACKEND_HOST", "127.0.0.1")
    port = int(os.getenv("PYTHON_BACKEND_PORT", "8000"))
    uvicorn.run(app, host=host, port=port)
