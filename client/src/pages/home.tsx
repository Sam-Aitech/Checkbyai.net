import { Suspense, lazy } from "react";
import SEOHead from "@/components/SEOHead";
import PageLayout from "@/components/PageLayout";
import { HOME_TITLE, HOME_DESCRIPTION } from "@shared/seo";
import { buildHomeSchema } from "@shared/homeSchema";

const HeroSection = lazy(() => import("@/components/HeroSection"));

function LoadingSpinner() {
  return (
    <div className="flex items-center justify-center py-8">
      <div className="animate-spin h-8 w-8 border-2 border-primary border-t-transparent rounded-full"></div>
    </div>
  );
}

export default function Home() {
  const homePageSEO = {
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    keywords: "sponsor licence revoked alert, UK sponsor monitor, sponsor licence check, visa revocation alert, sponsored job alerts, UK immigration, alert pass",
    canonicalUrl: "https://checkbyai.net/",
    structuredData: buildHomeSchema(),
  };

  return (
    <PageLayout hideFooter darkNav>
      <SEOHead {...homePageSEO} />
      <Suspense fallback={<LoadingSpinner />}>
        <HeroSection />
      </Suspense>
    </PageLayout>
  );
}
