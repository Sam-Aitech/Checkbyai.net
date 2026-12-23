import { SiYoutube } from "react-icons/si";
import { Link } from "wouter";
import BrandLogo from "@/components/BrandLogo";
import { COMPANY_DETAILS } from "@/lib/companyDetails";
import { footerColumns } from "@/lib/navigation";

const linkClass =
  "inline-flex min-h-11 items-center rounded text-sm font-medium text-surface-inverse-muted transition-colors hover:text-surface-inverse-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent md:min-h-0";

export default function Footer() {
  const companyDetailLines = [COMPANY_DETAILS.companyNumber, COMPANY_DETAILS.registeredOffice, COMPANY_DETAILS.icoRegistration].filter(
    (line): line is string => Boolean(line),
  );

  return (
    <footer className="bg-surface-inverse text-surface-inverse-foreground">
      <div className="mx-auto max-w-7xl px-6 sm:px-8 lg:px-12">
        <div className="grid grid-cols-1 gap-10 py-16 md:grid-cols-6">
          <div className="md:col-span-2">
            <BrandLogo variant="dark" size="lg" className="mb-6" />
            <p className="mb-8 max-w-md text-sm leading-relaxed text-surface-inverse-muted">
              Independent monitoring of the UK sponsor licence register, with email, WhatsApp and SMS digests when a sponsor's licence
              changes. Plus a document check for Certificates of Sponsorship.
            </p>
            <a
              href="https://www.youtube.com/@CheckByAi"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-surface-inverse-border px-4 py-2.5 text-xs font-medium text-surface-inverse-foreground transition-colors hover:border-surface-inverse-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
              aria-label="Visit our YouTube channel"
            >
              <SiYoutube className="h-4 w-4" aria-hidden="true" />
              YouTube channel
            </a>
          </div>

          {footerColumns().map((column) => {
            const isLegal = column.label === "Legal";
            return (
              <nav key={column.label} aria-label={column.label}>
                <h2 className="type-caption mb-6 uppercase text-surface-inverse-muted">{column.label}</h2>
                <ul className="space-y-3">
                  {column.links.map((link) => (
                    <li key={link.href}>
                      {isLegal || link.href.startsWith("/guides/") ? (
                        // Static HTML documents, not app routes.
                        <a href={link.href} className={linkClass}>
                          {link.label}
                        </a>
                      ) : (
                        <Link href={link.href} className={linkClass}>
                          {link.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </nav>
            );
          })}
        </div>

        <div className="border-t border-surface-inverse-border py-8">
          <div className={`mb-8 grid grid-cols-1 gap-8 ${companyDetailLines.length > 0 ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
            {companyDetailLines.length > 0 && (
              <div>
                <h2 className="type-caption mb-3 uppercase text-surface-inverse-muted">Company details</h2>
                <p className="text-xs leading-relaxed text-surface-inverse-muted">
                  {companyDetailLines.map((line, i) => (
                    <span key={line}>
                      {line}
                      {i < companyDetailLines.length - 1 && <br />}
                    </span>
                  ))}
                </p>
              </div>
            )}
            <div>
              <h2 className="type-caption mb-3 uppercase text-surface-inverse-muted">Data protection</h2>
              <p className="text-xs leading-relaxed text-surface-inverse-muted">
                We comply with UK GDPR and the Data Protection Act 2018. We process document metadata only. Original documents are deleted
                immediately after verification. Free users: results are removed when you leave the site. Paid accounts: only verification
                results are kept, never original documents. You can ask us to erase your data at any time at{" "}
                <a
                  href="mailto:support@checkbyai.net"
                  className="rounded text-surface-inverse-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent"
                >
                  support@checkbyai.net
                </a>
                .
              </p>
            </div>
            <div>
              <h2 className="type-caption mb-3 uppercase text-surface-inverse-muted">Regulatory notice</h2>
              <p className="text-xs leading-relaxed text-surface-inverse-muted">
                This tool provides technical analysis only and is not legal or immigration advice. We process data under Article 6(1)(f) UK
                GDPR (legitimate interests) for fraud prevention.
              </p>
            </div>
          </div>
          <div className="space-y-2 text-center">
            <p className="text-xs font-medium text-surface-inverse-muted">
              &copy; {new Date().getFullYear()}{" "}
              <Link href="/" className="rounded transition-colors hover:text-surface-inverse-foreground">
                CheckByAI
              </Link>
              . All rights reserved.
            </p>
            <p className="text-xs text-surface-inverse-muted">CheckByAI is not affiliated with the UK Home Office or UK Visas and Immigration (UKVI).</p>
          </div>
        </div>
      </div>
    </footer>
  );
}
