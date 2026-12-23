/**
 * Build-time rendering of the SAME anonymous components used in the browser.
 * No session, authenticated query data, credentials or network access is used.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { Router } from "wouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import PageLayout from "@/components/PageLayout";
import HeroSection from "@/components/HeroSection";
import SponsorMonitor from "@/pages/SponsorMonitor";
import Pricing from "@/pages/Pricing";
import CosPricing from "@/pages/CosPricing";
import SponsorDirectory from "@/pages/SponsorDirectory";
import SponsorChanges from "@/pages/SponsorChanges";
import Technology from "@/pages/Technology";
import AIGuide from "@/pages/AIGuide";
import COSGuide from "@/pages/COSGuide";
import CheckFakeCoS from "@/pages/CheckFakeCoS";
import WhatToDoFakeCoS from "@/pages/WhatToDoFakeCoS";
import About from "@/pages/About";
import ApiDocs from "@/pages/ApiDocs";
import { PUBLIC_RENDER_ROUTES } from "@shared/publicRoutes";

function Home() {
  // Eager HeroSection here avoids prerendering Home's lazy-loading spinner.
  return <PageLayout hideNav hideFooter darkNav><HeroSection /></PageLayout>;
}

const pages: Record<string, React.ComponentType> = {
  "/": Home, "/sponsor-monitor": SponsorMonitor, "/pricing": Pricing,
  "/cos-pricing": CosPricing, "/sponsors": SponsorDirectory,
  "/sponsor-changes": SponsorChanges, "/technology": Technology,
  "/ai-guide": AIGuide, "/cos-guide": COSGuide, "/check-fake-cos": CheckFakeCoS,
  "/what-to-do-fake-cos": WhatToDoFakeCoS, "/about": About, "/api-docs": ApiDocs,
};

export function renderPublicPages(): Record<string, string> {
  return Object.fromEntries(PUBLIC_RENDER_ROUTES.map((route) => {
    const Page = pages[route];
    const client = new QueryClient({
      defaultOptions: { queries: {
        enabled: false, retry: false, gcTime: Infinity,
        queryFn: async () => { throw new Error("Network queries are forbidden during public prerendering"); },
      } },
    });
    client.setQueryData(["/api/auth/user"], null);
    try {
      return [route, renderToStaticMarkup(
        <HelmetProvider><QueryClientProvider client={client}>
          <Router ssrPath={route}><TooltipProvider><Page /></TooltipProvider></Router>
        </QueryClientProvider></HelmetProvider>,
      )];
    } finally {
      client.clear();
    }
  }));
}
