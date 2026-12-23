import SEOHead from "@/components/SEOHead";
import PageLayout from "@/components/PageLayout";
import HeroSection from "@/components/HeroSection";
import { HOME_TITLE, HOME_DESCRIPTION } from "@shared/seo";
import { buildHomeSchema } from "@shared/homeSchema";

export default function Home() {
  const homePageSEO = {
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    keywords:
      "sponsor licence revoked alert, UK sponsor monitor, sponsor licence check, visa revocation alert, sponsored job alerts, UK immigration, alert pass",
    canonicalUrl: "https://checkbyai.net/",
    structuredData: buildHomeSchema(),
  };

  return (
    <PageLayout hideNav hideFooter darkNav>
      <SEOHead {...homePageSEO} />
      <HeroSection />
    </PageLayout>
  );
}
