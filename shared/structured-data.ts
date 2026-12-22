/**
 * Who Josh Moore is, in the format search engines read (schema.org JSON-LD).
 *
 * scripts/prerender-seo.ts bakes the output of `structuredDataFor` into the source
 * HTML of every route, so crawlers that never run JavaScript still get it.
 *
 * Rules for this file:
 *   - Every fact here also appears in the site's visible copy. Google ignores or
 *     penalises markup that says something the page does not.
 *   - Nothing about a fund, a club, raising money or returns.
 *   - /about is the ProfilePage. Every other page points back to the same Person @id,
 *     which is what lets a search engine treat all of it as one man and not as the
 *     other Josh Moores (athletes, and a Realtor in Saginaw).
 *   - The music name stays in the press kit copy and out of the Person record on
 *     purpose, so the record files him as a real estate investor.
 */
import { COMPANY, SOCIAL_LINKS } from "../client/src/components/site/siteData.ts";
import { podcastLinks, pressLinks } from "../client/src/content/media-kit.ts";
import { canonicalUrl, SITE_ORIGIN, type RouteSeo } from "./seo-routes.ts";

export const PERSON_ID = `${SITE_ORIGIN}/#josh-moore`;
export const WEBSITE_ID = `${SITE_ORIGIN}/#website`;

/** Same @id the company's own site uses for itself, so the two records join up. */
export const COMPANY_ID = `${COMPANY.url}/#organization`;

type Json = Record<string, unknown>;

const personRef: Json = { "@id": PERSON_ID };

/** Enough to stand on its own on pages that are not about Josh. */
const personStub: Json = {
  "@type": "Person",
  "@id": PERSON_ID,
  name: "Josh Moore",
  url: `${SITE_ORIGIN}/`,
};

const company: Json = {
  "@type": "Organization",
  "@id": COMPANY_ID,
  name: COMPANY.name,
  url: COMPANY.url,
  founder: personRef,
};

const person: Json = {
  ...personStub,
  givenName: "Josh",
  familyName: "Moore",
  image: `${SITE_ORIGIN}/media-kit/josh-current.jpg`,
  jobTitle: ["Real Estate Investor", "Co-Founder"],
  description:
    `Josh Moore is a West Michigan real estate investor and co-founder of ${COMPANY.name}. He buys houses, multifamily, mobile home parks and RV parks, more often with creative finance than with a bank.`,
  disambiguatingDescription:
    `West Michigan real estate investor and co-founder of ${COMPANY.name}. A buyer, not a real estate agent.`,
  worksFor: { "@id": COMPANY_ID },
  workLocation: {
    "@type": "Place",
    name: "West Michigan",
    address: { "@type": "PostalAddress", addressRegion: "MI", addressCountry: "US" },
  },
  knowsAbout: [
    "Real estate investing",
    "Creative financing",
    "Seller financing",
    "Subject-to deals",
    "Lease options",
    "Wrap-around mortgages",
  ],
  sameAs: SOCIAL_LINKS.map((s) => s.url),
};

const website: Json = {
  "@type": "WebSite",
  "@id": WEBSITE_ID,
  name: "Josh Moore",
  alternateName: ["itsjoshmoore", "itsjoshmoore.com"],
  url: `${SITE_ORIGIN}/`,
  inLanguage: "en-US",
  publisher: personRef,
};

/** Interviews and profiles about Josh, straight from the press kit lists. */
function coverage(): Json[] {
  const podcasts = podcastLinks.map((item) => ({
    "@type": "PodcastEpisode",
    name: item.title,
    url: item.href,
    partOfSeries: { "@type": "PodcastSeries", name: item.publication },
  }));
  // Wire copies of a press release are on the page but are not coverage.
  const articles = pressLinks
    .filter((item) => !/press release/i.test(item.type))
    .map((item) => ({
      "@type": "Article",
      headline: item.title,
      url: item.href,
      publisher: { "@type": "Organization", name: item.publication },
    }));
  return [...podcasts, ...articles];
}

export function structuredDataFor(route: RouteSeo): Json {
  const url = canonicalUrl(route.path);
  const page: Json = {
    "@type": "WebPage",
    "@id": `${url}#webpage`,
    url,
    name: route.title,
    description: route.description,
    inLanguage: "en-US",
    isPartOf: { "@id": WEBSITE_ID },
  };

  switch (route.path) {
    case "/":
      return graph([website, { ...page, about: personRef }, person, company]);
    case "/about":
      return graph([
        website,
        { ...page, "@type": "ProfilePage", dateModified: route.lastmod, mainEntity: personRef },
        person,
        company,
      ]);
    case "/mediakit":
      return graph([
        website,
        { ...page, mainEntity: personRef },
        {
          ...person,
          award: [
            "Best Seller Finance Strategist in West Michigan of 2026, Best of Best Review",
            "Six-Figure Creative Campus Award",
          ],
          affiliation: {
            "@type": "Organization",
            name: "Addison North",
            url: "https://addisonnorth.org/about/",
          },
          subjectOf: coverage(),
        },
        company,
      ]);
    default:
      return graph([website, { ...page, publisher: personRef }, personStub]);
  }
}

function graph(nodes: Json[]): Json {
  return { "@context": "https://schema.org", "@graph": nodes };
}

/** JSON that is safe inside a <script> element: "<" can never close the tag. */
export function structuredDataScript(route: RouteSeo): string {
  return JSON.stringify(structuredDataFor(route)).replace(/</g, "\\u003c");
}
