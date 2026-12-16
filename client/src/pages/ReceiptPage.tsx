import { useEffect, useState } from 'react';
import { Link, useParams } from 'wouter';
import { CheckCircle, XCircle, AlertTriangle, Hash, Clock, Shield, Copy, Check } from 'lucide-react';
import { unwrapApiEnvelope } from '@/lib/apiEnvelope';

// A receipt carries a verdict, a date and its integrity data. It never carries the engine's
// score or how many checks ran: that stays private. While an admin is still reviewing the
// result the server returns only `status: 'pending_review'` (no verdict, no hashes).
interface ReceiptData {
  receiptId: string;
  status?: 'pending_review';
  documentHash?: string;
  result?: 'genuine' | 'suspicious' | 'fake' | 'inconclusive';
  verifiedAt: string;
  integrityHash?: string;
  signature?: string;
}

function ResultBadge({ result }: { result: NonNullable<ReceiptData['result']> }) {
  if (result === 'genuine') {
    return (
      <span role="status" aria-label="Verdict: Genuine" className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400">
        <CheckCircle className="w-4 h-4" aria-hidden="true" />
        Genuine
      </span>
    );
  }
  if (result === 'suspicious') {
    return (
      <span role="status" aria-label="Verdict: Needs expert check" className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400">
        <AlertTriangle className="w-4 h-4" aria-hidden="true" />
        Needs expert check
      </span>
    );
  }
  if (result === 'inconclusive') {
    return (
      <span role="status" aria-label="Verdict: Needs human review" className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400">
        <Shield className="w-4 h-4" aria-hidden="true" />
        Needs review
      </span>
    );
  }
  return (
    <span role="status" aria-label="Verdict: Fake" className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400">
      <XCircle className="w-4 h-4" aria-hidden="true" />
      Fake
    </span>
  );
}

function CopyButton({ value, label }: Readonly<{ value: string; label: string }>) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(value).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => {
        // Clipboard access denied (permissions or insecure context): leave the button state unchanged.
      },
    );
  };
  return (
    <button
      onClick={copy}
      className="ml-2 p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors flex-shrink-0"
      aria-label={copied ? `Copied ${label}` : `Copy ${label}`}
      title={copied ? "Copied" : `Copy ${label}`}
    >
      {copied ? <Check className="w-3.5 h-3.5 text-green-500" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
    </button>
  );
}

function HashRow({ label, value }: Readonly<{ label: string; value: string }>) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-3 py-3 border-b border-gray-100 dark:border-gray-800 last:border-0">
      <span className="sm:w-36 sm:flex-shrink-0 text-sm text-gray-500 dark:text-gray-400 sm:pt-0.5">{label}</span>
      <div className="flex items-center flex-1 min-w-0">
        <span className="text-sm font-mono text-gray-800 dark:text-gray-200 break-all">{value}</span>
        <CopyButton value={value} label={label} />
      </div>
    </div>
  );
}

export default function ReceiptPage() {
  const params = useParams<{ receiptId: string }>();
  const receiptId = params.receiptId;

  const [data, setData] = useState<ReceiptData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!receiptId) return;
    setLoading(true);
    fetch(`/api/receipt/${receiptId}`)
      .then(async r => {
        if (!r.ok) {
          const j = await r.json().catch(() => ({}));
          throw new Error(j.message || 'Receipt not found');
        }
        return r.json();
      })
      .then(json => setData(unwrapApiEnvelope<ReceiptData>(json)))
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, [receiptId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-gray-500 dark:text-gray-400">Loading receipt…</p>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center px-4">
        <div className="max-w-md w-full text-center space-y-4">
          <XCircle className="w-12 h-12 text-red-400 mx-auto" />
          <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-100">Receipt Not Found</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">{error || 'This receipt ID does not exist or has expired.'}</p>
          <Link href="/" className="inline-block mt-2 text-blue-600 dark:text-blue-400 text-sm hover:underline">
            ← Back to CheckByAI
          </Link>
        </div>
      </div>
    );
  }

  if (data.status === 'pending_review' || !data.result) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center px-4">
        <div className="max-w-md w-full text-center space-y-4" role="status">
          <Clock className="w-12 h-12 text-blue-400 mx-auto" aria-hidden="true" />
          <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-100">Still being checked</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            This document is being checked with the company and other data. The receipt will show the result once our team has finished. We will email you.
          </p>
          <span className="block text-xs text-gray-400 font-mono">{data.receiptId}</span>
          <Link href="/" className="inline-block mt-2 text-blue-600 dark:text-blue-400 text-sm hover:underline">
            ← Back to CheckByAI
          </Link>
        </div>
      </div>
    );
  }

  const verifiedDate = new Date(data.verifiedAt);
  const formattedDate = verifiedDate.toLocaleDateString('en-GB', {
    day: '2-digit', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 py-10 px-4">
      <div className="max-w-2xl mx-auto space-y-6">

        {/* Header */}
        <div className="flex items-center justify-between">
          <Link href="/" className="text-sm text-blue-600 dark:text-blue-400 hover:underline">
            ← CheckByAI
          </Link>
          <span className="text-xs text-gray-400 dark:text-gray-600 font-mono">{data.receiptId}</span>
        </div>

        {/* Main card */}
        <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">

          {/* Top band */}
          <div className={`px-6 py-5 border-b border-gray-100 dark:border-gray-700 ${
            data.result === 'genuine'
              ? 'bg-green-50 dark:bg-green-900/20'
              : data.result === 'suspicious'
              ? 'bg-amber-50 dark:bg-amber-900/20'
              : 'bg-red-50 dark:bg-red-900/20'
          }`}>
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div>
                <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-widest mb-1">Verification Receipt</p>
                <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100">UK CoS Document Check</h1>
              </div>
              <ResultBadge result={data.result} />
            </div>
          </div>

          {/* Details */}
          <div className="px-6 py-5 space-y-0">

            {/* Date */}
            <div className="flex items-center gap-3 py-3 border-b border-gray-100 dark:border-gray-800">
              <Clock className="w-4 h-4 text-gray-400 flex-shrink-0" />
              <span className="w-36 flex-shrink-0 text-sm text-gray-500 dark:text-gray-400">Verified at</span>
              <span className="text-sm text-gray-800 dark:text-gray-200">{formattedDate}</span>
            </div>

            {/* Hashes */}
            <div className="pt-2">
              <div className="flex items-center gap-2 mb-2">
                <Hash className="w-3.5 h-3.5 text-gray-400" />
                <span className="text-xs font-semibold text-gray-400 dark:text-gray-500 uppercase tracking-widest">Cryptographic Audit Trail</span>
              </div>
              <div className="bg-gray-50 dark:bg-gray-900/50 rounded-xl px-4 py-1 border border-gray-100 dark:border-gray-700">
                <HashRow label="Receipt ID" value={data.receiptId} />
                {data.documentHash && <HashRow label="Document hash" value={data.documentHash} />}
                {data.integrityHash && <HashRow label="Integrity hash" value={data.integrityHash} />}
                {data.signature && <HashRow label="Signature" value={data.signature} />}
              </div>
            </div>
          </div>
        </div>

        {/* Footer note */}
        <div className="mt-4 p-4 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-xl">
          <p className="text-center text-sm text-blue-800 dark:text-blue-300 font-medium">
            Technical analysis only — not a Home Office decision, not legal advice, not proof for a visa application.
          </p>
          <p className="text-center text-xs text-blue-600 dark:text-blue-400 mt-1">
            CheckByAI is independent and not affiliated with the Home Office/UKVI. Verify your sponsor on the{' '}
            <a href="https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers" target="_blank" rel="noopener noreferrer" className="underline font-semibold">GOV.UK register</a>.
            Result reflects the document as uploaded at the time shown.
          </p>
        </div>
        <p className="text-center text-xs text-gray-400 dark:text-gray-600 mt-3">
          This receipt was generated by CheckByAI. The signature is issued by CheckByAI and can be checked against our records: a receipt that does not match them will not verify.{' '}
          <Link href="/" className="text-blue-500 hover:underline">Verify another document →</Link>
        </p>

      </div>
    </div>
  );
}
