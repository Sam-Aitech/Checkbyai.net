/** Shared, HTML-safe JSON-LD serialization for React prerendering and HTTP templates. */
export function serializeJsonLd(value: object): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export interface BreadcrumbItem {
  name: string;
  url: string;
}

export function buildBreadcrumbSchema(items: BreadcrumbItem[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem", position: index + 1, name: item.name, item: item.url,
    })),
  };
}

export function buildPageSchema(graph: object[]) {
  return { "@context": "https://schema.org", "@graph": graph };
}

export function buildFaqSchema(questions: { question: string; answer: string }[]) {
  return {
    "@type": "FAQPage",
    mainEntity: questions.map(({ question, answer }) => ({
      "@type": "Question", name: question,
      acceptedAnswer: { "@type": "Answer", text: answer },
    })),
  };
}

export function buildArticleSchema(headline: string, description: string, route: string) {
  return {
    "@type": "Article", headline, description, datePublished: "2026-02-16",
    mainEntityOfPage: `https://checkbyai.net${route}`,
    author: { "@type": "Organization", name: "CheckByAI", url: "https://checkbyai.net" },
    publisher: { "@type": "Organization", name: "CheckByAI", url: "https://checkbyai.net" },
  };
}

export function buildHowToSchema(name: string, steps: { name: string; text: string }[]) {
  return {
    "@type": "HowTo", name,
    step: steps.map((step, index) => ({ "@type": "HowToStep", position: index + 1, ...step })),
  };
}
