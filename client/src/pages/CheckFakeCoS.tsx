import { Link } from "wouter";
import { Shield, AlertTriangle, FileSearch, Eye, Clock, FileText, ArrowRight, CheckCircle } from "lucide-react";
import { motion } from "framer-motion";
import { useInView } from "react-intersection-observer";
import { spring, fadeUp } from "@/lib/animations";
import SEOHead from "@/components/SEOHead";
import PageLayout from "@/components/PageLayout";
import { Button } from "@/components/ui/button";
import { buildCheckFakeCosSchema } from "@shared/guideSchemas";

function ScrollSection({ children, className = "", delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  const [ref, inView] = useInView({ triggerOnce: true, threshold: 0.15 });
  return (
    <motion.div
      ref={ref}
      initial={fadeUp.initial}
      animate={inView ? fadeUp.animate : fadeUp.initial}
      transition={{ ...spring, delay }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

const signs = [
  {
    number: 1,
    icon: <Shield className="w-6 h-6 text-foreground" />,
    title: "The sponsor isn't on the official register",
    description:
      "Every legitimate UK employer who can issue a Certificate of Sponsorship must hold an active sponsor licence listed on the official Home Office register. If the company name on your CoS does not appear on the government's published list of licensed sponsors, this is the single strongest indicator that your document is fraudulent. You can search the register directly on gov.uk, or check the licence listing instantly (no login) via our Sponsor Register — note this checks the licence listing only, not the CoS document itself, which needs separate forensic verification below.",
  },
  {
    number: 2,
    icon: <FileSearch className="w-6 h-6 text-foreground" />,
    title: "Formatting inconsistencies",
    description:
      "Genuine CoS documents produced through official UKVI systems follow a consistent visual format. Fraudulent documents often contain subtle but telling differences: incorrect fonts, irregular spacing, misaligned fields, or layouts that don't match the standard template. If sections appear unevenly spaced, text sizes vary unexpectedly, or the overall layout looks unprofessional compared to verified examples, treat this as a serious warning sign.",
  },
  {
    number: 3,
    icon: <Eye className="w-6 h-6 text-foreground" />,
    title: "Suspicious metadata (hidden PDF creation data)",
    description:
      "Every PDF carries hidden data (metadata) that reveals how and where it was created — plain English: the invisible stamp showing which software made it. Genuine CoS documents are generated through UKVI's Sponsor Management System (SMS, the official Home Office system) — not consumer software. If the metadata shows the PDF was created or edited using Microsoft Word, Adobe Photoshop, GIMP, or similar desktop applications, this strongly suggests the document was fabricated rather than generated through official channels.",
  },
  {
    number: 4,
    icon: <FileText className="w-6 h-6 text-foreground" />,
    title: "Incorrect or missing reference numbers",
    description:
      "Every genuine Certificate of Sponsorship is assigned a unique reference number that follows a specific alphanumeric pattern defined by the Home Office. If the reference number on your CoS is missing entirely, uses an incorrect format, or contains characters that don't conform to the established pattern, the document is very likely to be forged. A valid CoS reference number is essential for any successful visa application.",
  },
  {
    number: 5,
    icon: <Clock className="w-6 h-6 text-foreground" />,
    title: "Timeline doesn't add up",
    description:
      "Document timestamps can reveal tampering that the naked eye would miss. Watch for PDF creation dates that fall on weekends or public holidays when UKVI systems are unlikely to generate documents, modification dates that predate the creation date, or validity periods that don't align with standard Home Office processing timelines. Any logical inconsistency in the document's chronology should raise immediate concern.",
  },
];

export default function CheckFakeCoS() {
  const [headerRef, headerInView] = useInView({ triggerOnce: true, threshold: 0.15 });

  return (
    <PageLayout>
      <SEOHead
        title="5 Signs Your Certificate of Sponsorship Might Be Fake | CheckByAI"
        description="How to spot a fake UK Certificate of Sponsorship. Learn the 5 warning signs of a fraudulent CoS document and what to do if you suspect yours isn't genuine."
        canonicalUrl="https://checkbyai.net/check-fake-cos"
        ogTitle="Is Your CoS Fake? 5 Warning Signs to Check Now"
        ogDescription="Don't risk your visa on a fake Certificate of Sponsorship. Learn how to spot the warning signs."
        keywords="fake certificate of sponsorship, fake CoS, how to check CoS genuine, fake visa documents UK, CoS scam, fake sponsor letter"
        breadcrumbs={[
          { name: "Home", url: "https://checkbyai.net" },
          { name: "Guides", url: "https://checkbyai.net/cos-guide" },
          { name: "Check Fake CoS", url: "https://checkbyai.net/check-fake-cos" },
        ]}
        structuredData={buildCheckFakeCosSchema()}
      />
      <div className="bg-background">
        <div className="max-w-4xl mx-auto px-4 py-12">
          <motion.div
            ref={headerRef}
            initial={{ opacity: 0, y: 32 }}
            animate={headerInView ? { opacity: 1, y: 0 } : { opacity: 0, y: 32 }}
            transition={spring}
            className="text-center mb-12"
          >
            <span className="editorial-caption bg-destructive/10 text-destructive rounded-full px-3 py-1.5 inline-flex items-center gap-2 mb-4">
              <AlertTriangle className="w-4 h-4" />
              Fraud Prevention Guide
            </span>
            <h1 className="editorial-heading text-5xl md:text-6xl text-foreground mb-4">
              5 Signs Your Certificate of Sponsorship Might Be Fake
            </h1>
            <p className="text-muted-foreground editorial-body text-xl max-w-2xl mx-auto">
              Protect yourself from CoS fraud — learn how to spot the warning signs before you risk your visa application
            </p>
          </motion.div>

          <ScrollSection className="mb-10">
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-border shadow-sm p-6">
              <p className="text-muted-foreground editorial-body leading-relaxed">
                Fake Certificate of Sponsorship documents are a growing problem in UK immigration. Fraudsters target applicants who are unfamiliar with the visa process, selling fabricated or tampered CoS documents that can lead to automatic visa refusal and a potential ban from future applications. Whether you received your CoS through an agent, a recruiter, or directly from an employer, it is essential to verify its authenticity before submitting your Skilled Worker visa application. Below are the five most common warning signs that your CoS may not be genuine.
              </p>
            </div>
          </ScrollSection>

          <div className="grid gap-6 mb-12">
            {signs.map((sign, index) => (
              <ScrollSection key={sign.number} delay={index * 0.08}>
                <div className="bg-white dark:bg-gray-900 rounded-xl border border-border shadow-sm p-6">
                  <div className="flex items-start gap-4">
                    <div className="flex-shrink-0 w-10 h-10 bg-primary/10 rounded-xl flex items-center justify-center font-bold text-foreground">
                      {sign.number}
                    </div>
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-2">
                        {sign.icon}
                        <h2 className="editorial-subheading text-foreground text-lg">{sign.title}</h2>
                      </div>
                      <p className="text-muted-foreground editorial-body text-sm leading-relaxed">{sign.description}</p>
                    </div>
                  </div>
                </div>
              </ScrollSection>
            ))}
          </div>

          <ScrollSection className="mb-10">
            <div className="bg-muted border border-border rounded-xl p-8 text-center">
              <Shield className="w-12 h-12 text-primary mx-auto mb-4" aria-hidden="true" />
              <h2 className="editorial-subheading text-foreground text-2xl mb-2">
                Don't guess — verify your CoS
              </h2>
              <p className="text-muted-foreground editorial-body max-w-xl mx-auto mb-2">
                Our AI-powered verification gives technical risk signals on your Certificate of Sponsorship — metadata, formatting, reference patterns. CheckByAI is independent, not the Home Office; only the Home Office decides visas.
              </p>
              <p className="text-sm text-muted-foreground max-w-xl mx-auto mb-6">
                🔒 PDF only · Deleted immediately · UK GDPR — <a href="/data-security.html" className="underline font-medium">Data Security</a>
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                <Link href="/cos-pricing">
                  <Button size="lg" className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-full h-auto min-h-12 py-3 whitespace-normal text-center">
                    <CheckCircle className="w-5 h-5 mr-2" aria-hidden="true" />
                    Verify a CoS Document — View Plans
                  </Button>
                </Link>
                <Link href="/sponsors">
                  <Button size="lg" variant="outline" className="border-primary/30 text-primary hover:bg-primary/10 rounded-full h-auto min-h-12 py-3 whitespace-normal text-center">
                    Check Licence Listing (Free, No Login)
                    <ArrowRight className="w-4 h-4 ml-2" aria-hidden="true" />
                  </Button>
                </Link>
              </div>
              <p className="text-xs text-muted-foreground mt-3">Document verification needs credits/login and is currently in closed beta (approval usually within 24h). Licence-listing checks are instant with no login — they do not verify the document itself.</p>
            </div>
          </ScrollSection>

          <ScrollSection>
            <div className="text-center">
              <p className="text-sm text-foreground editorial-body max-w-2xl mx-auto bg-info/10 border border-info/20 rounded-xl p-4">
                CheckByAI gives technical risk signals only. Only the Home Office decides. Always verify your sponsor on GOV.UK and seek OISC advice. This guide is for education, not legal advice. CheckByAI is not affiliated with the UK Home Office or UKVI.
              </p>
            </div>
          </ScrollSection>
        </div>
      </div>
    </PageLayout>
  );
}