// One source for the header menu and the footer columns, so a page is named, described and
// linked the same way everywhere. Pure data: icons are picked by key in the components.
import { STATIC_GUIDES } from "@shared/publicRoutes";

export type NavIcon = "search" | "bell" | "trend" | "file" | "credit" | "alert" | "book" | "cpu" | "code" | "info";

export interface NavLink {
  href: string;
  label: string;
  desc?: string;
  icon?: NavIcon;
}

export interface NavGroup {
  label: string;
  links: NavLink[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Sponsor alerts",
    links: [
      { href: "/sponsors", label: "Sponsor register", desc: "Search 124,000+ licensed UK sponsors", icon: "search" },
      { href: "/sponsor-monitor", label: "Sponsor monitor", desc: "Get alerted when a licence changes", icon: "bell" },
      { href: "/sponsor-changes", label: "Licence changes", desc: "Recent additions, revocations and downgrades", icon: "trend" },
      { href: "/pricing", label: "Alert plans", desc: "Annual passes and monthly plans", icon: "credit" },
    ],
  },
  {
    label: "CoS check",
    links: [
      { href: "/dashboard", label: "Verify a CoS", desc: "Upload a Certificate of Sponsorship PDF", icon: "file" },
      { href: "/cos-pricing", label: "CoS credits", desc: "Plans for document checks", icon: "credit" },
      { href: "/check-fake-cos", label: "Spot a fake CoS", desc: "Five warning signs before you risk your visa", icon: "alert" },
      { href: "/what-to-do-fake-cos", label: "Bought a fake CoS?", desc: "What to do next", icon: "alert" },
    ],
  },
  {
    label: "Resources",
    links: [
      { href: "/cos-guide", label: "CoS guide", desc: "Certificates of Sponsorship explained", icon: "book" },
      ...STATIC_GUIDES.map((guide) => ({ href: guide.path, label: guide.label, desc: guide.desc, icon: "book" as const })),
      { href: "/ai-guide", label: "AI guide", desc: "How the document check works", icon: "cpu" },
      { href: "/technology", label: "Technology", desc: "What sits behind CheckByAI", icon: "cpu" },
      { href: "/api-docs", label: "API docs (pilot)", desc: "Limited pilot, approval required", icon: "code" },
      { href: "/about", label: "About", desc: "Who runs CheckByAI", icon: "info" },
    ],
  },
];

export const LEGAL_LINKS: NavLink[] = [
  { href: "/privacy.html", label: "Privacy policy" },
  { href: "/terms.html", label: "Terms of service" },
  { href: "/data-security.html", label: "Data security" },
];

/** Shown in the header for signed-in users who have no dashboard link (free plan). */
export const ACCOUNT_LINKS: NavLink[] = [{ href: "/sponsor-monitor", label: "My watchlist" }];

/** The signed-in customer's own results page. Shown to every signed-in user. */
export const MY_CHECKS_LINK: NavLink = { href: "/history", label: "My checks" };

export function footerColumns(): NavGroup[] {
  return [...NAV_GROUPS.map((g) => ({ label: g.label, links: g.links })), { label: "Legal", links: LEGAL_LINKS }];
}
