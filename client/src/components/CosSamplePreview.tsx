import { Upload, FileSearch, Fingerprint, CheckCircle2 } from 'lucide-react';

// Customer-facing copy describes outcomes only: never check names, methods, counts or scores.
const STEPS = [
  {
    icon: Upload,
    title: '1. Upload',
    description: 'Upload the Certificate of Sponsorship PDF you received. It is analysed in-memory and deleted immediately after.',
  },
  {
    icon: FileSearch,
    title: '2. Analysis',
    description: 'We analyse the file for signs that it was changed after it was issued.',
  },
  {
    icon: Fingerprint,
    title: '3. Checked with the company',
    description: 'If a result is not clear, our team checks the document with the company and other data before telling you.',
  },
  {
    icon: CheckCircle2,
    title: '4. Result',
    description: 'You get a clear Genuine or Fake result.',
  },
];

export default function CosSamplePreview() {
  return (
    <div className="mt-12 mb-12 grid lg:grid-cols-2 gap-10 items-start">
      <div>
        <ol className="space-y-4">
          {STEPS.map((step) => (
            <li key={step.title} className="flex gap-3">
              <span className="shrink-0 w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center">
                <step.icon className="w-4.5 h-4.5" />
              </span>
              <div>
                <p className="text-sm font-semibold text-foreground">{step.title}</p>
                <p className="text-sm text-muted-foreground">{step.description}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>

      <div>
        <p className="text-sm text-muted-foreground mb-2">Sample result (synthetic example)</p>
        <div className="p-5 theme-card text-center">
          <div className="inline-flex px-3 py-1.5 rounded-full text-sm font-semibold bg-success/10 text-success border border-success/20 mb-3">
            Genuine
          </div>
          <p className="text-xs text-muted-foreground">
            No signs of tampering were found in this file. Unclear documents show &ldquo;Checking with the company&rdquo; until our team has decided.
          </p>
        </div>
      </div>
    </div>
  );
}
