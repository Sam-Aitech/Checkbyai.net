import { Link } from "wouter";
import { ArrowRight } from "lucide-react";

interface NavigationLinksProps {
  className?: string;
}

export default function NavigationLinks({ className = "" }: NavigationLinksProps) {
  const links = [
    { href: "/sponsor-monitor", label: "Sponsor Monitor", description: "Get same-day or twice-daily digest alerts when a UK sponsor licence changes" },
    { href: "/dashboard", label: "Verify CoS", description: "Upload and verify your Certificate of Sponsorship" },
    { href: "/sponsor-changes", label: "Recent Changes", description: "See the latest sponsor licence changes detected" },
    { href: "/ai-guide", label: "AI Guide", description: "Learn about our AI verification technology" },
    { href: "/cos-guide", label: "CoS Guide", description: "Certificate of Sponsorship verification guide" },
    { href: "/technology", label: "Technology", description: "How our verification technology works" },
  ];

  return (
    <nav className={className} aria-label="Main navigation">
      <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
        {links.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="group theme-card-interactive block p-5 cursor-pointer"
          >
            <div className="flex items-center justify-between mb-2">
              <h3 className="font-semibold text-foreground text-sm">
                {link.label}
              </h3>
              <ArrowRight className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors" />
            </div>
            <p className="text-xs text-muted-foreground">
              {link.description}
            </p>
          </Link>
        ))}
      </div>
    </nav>
  );
}
