import { SITE } from "@/lib/site";

/**
 * Tells search engines what Synapse is (a developer tool, its prices, its
 * other names) so "Synapse" isn't confused with other products of the name.
 */
export function StructuredData() {
  const data = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE.url}/#org`,
        name: "Synapse",
        alternateName: ["Ask Synapse", "Synapse MCP"],
        url: SITE.url,
        logo: `${SITE.url}/logo.png`,
        email: SITE.supportEmail,
        sameAs: SITE.sameAs,
      },
      {
        "@type": "SoftwareApplication",
        name: "Synapse",
        alternateName: ["Ask Synapse", "Synapse MCP"],
        url: SITE.url,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Web",
        description: SITE.seoDescription,
        publisher: { "@id": `${SITE.url}/#org` },
        offers: [
          { "@type": "Offer", name: "Free", price: "0", priceCurrency: "INR" },
          { "@type": "Offer", name: "Pro", price: "799", priceCurrency: "INR" },
          {
            "@type": "Offer",
            name: "Team",
            description: "Per developer per month, from 3 developers",
            price: "699",
            priceCurrency: "INR",
          },
        ],
      },
    ],
  };
  return (
    <script
      type="application/ld+json"
      // JSON built here from constants, not user input.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  );
}
