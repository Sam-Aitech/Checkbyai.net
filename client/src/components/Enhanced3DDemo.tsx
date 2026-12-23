import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import CosForensicScanner3D from "@/components/three/CosForensicScanner3D";

interface Enhanced3DDemoProps {
  isVisible: boolean;
  onClose: () => void;
  onTryFreeCheck: () => void;
}

export default function Enhanced3DDemo({ isVisible, onClose, onTryFreeCheck }: Enhanced3DDemoProps) {
  if (!isVisible) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cos-3d-demo-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-surface-inverse/85 p-4 backdrop-blur-md"
    >
      <div className="relative max-h-[92dvh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-surface-inverse-border bg-surface-inverse p-6 text-surface-inverse-foreground shadow-lg sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="type-caption uppercase text-surface-inverse-accent">Interactive 3D Forensic Model</p>
            <h2 id="cos-3d-demo-title" className="type-h2 mt-1 text-surface-inverse-foreground">
              Certificate of Sponsorship Risk Inspection
            </h2>
            <p className="mt-2 max-w-xl text-sm text-surface-inverse-muted">
              Switch between PDF profiles below to inspect how register status, document producer metadata, and object stream geometry
              surface technical tampering signals.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close 3D forensic inspection"
            className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg border border-surface-inverse-border text-surface-inverse-foreground hover:bg-surface-inverse-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <CosForensicScanner3D active className="mt-6" />

        <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-surface-inverse-border pt-5">
          <Button
            variant="outline"
            onClick={onClose}
            className="border-surface-inverse-border bg-surface-inverse text-surface-inverse-foreground hover:bg-surface-inverse-border"
          >
            Close
          </Button>
          <Button variant="inverse" onClick={onTryFreeCheck}>
            Check a CoS PDF
          </Button>
        </div>
      </div>
    </div>
  );
}