import { useEffect } from 'react';
import { buildBreadcrumbSchema, serializeJsonLd, type BreadcrumbItem } from '@shared/structuredData';
import { buildOrganizationJsonLd, SITE_URL } from '@shared/seo';

interface SEOHeadProps {
  title: string;
  description: string;
  keywords?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImage?: string;
  canonicalUrl?: string;
  structuredData?: object;
  breadcrumbs?: BreadcrumbItem[];
  speakable?: boolean;
}

export default function SEOHead({
  title,
  description,
  keywords,
  ogTitle,
  ogDescription,
  ogImage,
  canonicalUrl,
  structuredData,
  breadcrumbs,
  speakable
}: SEOHeadProps) {
  useEffect(() => {
    document.title = title;
    // The server adds homepage-only head markup outside React's root. The
    // declarative page script replaces it on mount and handles route changes.
    document.getElementById('home-app-jsonld')?.remove();
    if (canonicalUrl !== SITE_URL) {
      document.getElementById('org-jsonld')?.remove();
    } else if (!document.getElementById('org-jsonld')) {
      const org = document.createElement('script');
      org.id = 'org-jsonld';
      org.type = 'application/ld+json';
      org.textContent = serializeJsonLd(buildOrganizationJsonLd());
      document.head.appendChild(org);
    }

    const updateMetaTag = (name: string, content: string, property?: boolean) => {
      const attribute = property ? 'property' : 'name';
      let meta = document.querySelector(`meta[${attribute}="${name}"]`) as HTMLMetaElement;
      
      if (!meta) {
        meta = document.createElement('meta');
        meta.setAttribute(attribute, name);
        document.head.appendChild(meta);
      }
      meta.content = content;
    };

    const updateLinkTag = (rel: string, href: string) => {
      let link = document.querySelector(`link[rel="${rel}"]`) as HTMLLinkElement;
      
      if (!link) {
        link = document.createElement('link');
        link.rel = rel;
        document.head.appendChild(link);
      }
      link.href = href;
    };

    updateMetaTag('title', title);
    updateMetaTag('description', description);
    if (keywords) updateMetaTag('keywords', keywords);

    updateMetaTag('og:title', ogTitle || title, true);
    updateMetaTag('og:description', ogDescription || description, true);
    updateMetaTag('og:type', 'website', true);
    
    if (ogImage) {
      updateMetaTag('og:image', ogImage, true);
    }

    if (canonicalUrl) {
      updateMetaTag('og:url', canonicalUrl, true);
      updateLinkTag('canonical', canonicalUrl);
    }

    updateMetaTag('twitter:title', ogTitle || title, true);
    updateMetaTag('twitter:description', ogDescription || description, true);
    updateMetaTag('twitter:card', 'summary_large_image', true);
    
    if (ogImage) {
      updateMetaTag('twitter:image', ogImage, true);
    }

  }, [title, description, keywords, ogTitle, ogDescription, ogImage, canonicalUrl, structuredData, breadcrumbs, speakable]);

  const schema = structuredData && speakable ? {
    ...structuredData,
    speakable: {
      "@type": "SpeakableSpecification",
      cssSelector: ["h1", ".editorial-subheading", "meta[name='description']"],
    },
  } : structuredData;

  // Render with the page, not in an effect: the public React prerender and
  // browser use the same schemas. React also removes these on navigation.
  return <>
    {schema && <script type="application/ld+json" data-page-schema
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(schema) }} />}
    {!!breadcrumbs?.length && <script type="application/ld+json" data-breadcrumb
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(buildBreadcrumbSchema(breadcrumbs)) }} />}
  </>;
}