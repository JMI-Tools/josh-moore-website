import { describe, expect, it } from "vitest";
import { COMPANY, SOCIAL_LINKS } from "../client/src/components/site/siteData";
import { fullBio, podcastLinks, pressLinks, shortBio } from "../client/src/content/media-kit";
import { SITE_ROUTES } from "./seo-routes";
import { COMPANY_ID, PERSON_ID, structuredDataFor, structuredDataScript } from "./structured-data";

type Node = Record<string, any>;
const nodes = (path: string): Node[] => {
  const route = SITE_ROUTES.find((r) => r.path === path)!;
  return structuredDataFor(route)["@graph"] as Node[];
};
const byId = (path: string, id: string) => nodes(path).filter((n) => n["@id"] === id);

describe("structured data", () => {
  it("names the same one person on every page", () => {
    for (const route of SITE_ROUTES) {
      const people = byId(route.path, PERSON_ID);
      expect(people, route.path).toHaveLength(1);
      expect(people[0]).toMatchObject({ "@type": "Person", name: "Josh Moore" });
    }
  });

  it("defines every @id it points to", () => {
    for (const route of SITE_ROUTES) {
      const graph = nodes(route.path);
      const defined = new Set(graph.map((n) => n["@id"]));
      const refs = [...JSON.stringify(graph).matchAll(/\{"@id":"([^"]+)"\}/g)].map((m) => m[1]);
      for (const ref of refs) expect(defined, `${route.path} -> ${ref}`).toContain(ref);
    }
  });

  it("makes /about the profile page, with the profiles and company that identify him", () => {
    const profile = nodes("/about").find((n) => n["@type"] === "ProfilePage")!;
    expect(profile.mainEntity).toEqual({ "@id": PERSON_ID });
    const [josh] = byId("/about", PERSON_ID);
    expect(josh.sameAs).toEqual(SOCIAL_LINKS.map((s) => s.url));
    expect(josh.worksFor).toEqual({ "@id": COMPANY_ID });
    expect(byId("/about", COMPANY_ID)[0]).toMatchObject({ name: COMPANY.name, founder: { "@id": PERSON_ID } });
  });

  it("lists his coverage on the press kit and leaves out press release copies", () => {
    const urls = byId("/mediakit", PERSON_ID)[0].subjectOf.map((n: Node) => n.url);
    const releases = pressLinks.filter((p) => /press release/i.test(p.type)).map((p) => p.href);
    expect(releases).toHaveLength(2);
    expect(urls).toHaveLength(podcastLinks.length + pressLinks.length - releases.length);
    for (const href of releases) expect(urls).not.toContain(href);
  });

  it("stays inside its script tag and off the topics that need counsel first", () => {
    for (const route of SITE_ROUTES) {
      const json = structuredDataScript(route);
      expect(json).not.toContain("<");
      expect(JSON.parse(json)["@context"]).toBe("https://schema.org");
      expect(json).not.toMatch(/\bfund\b|accredited|syndicat|raise capital|investor returns/i);
    }
  });

  it("spells the company one way in the bios", () => {
    for (const bio of [shortBio, fullBio]) expect(bio).toContain(`co-founder of ${COMPANY.name}`);
  });

  it("does not list the same story twice", () => {
    expect(new Set(pressLinks.map((p) => p.publication)).size).toBe(pressLinks.length);
    expect(new Set(pressLinks.map((p) => p.href)).size).toBe(pressLinks.length);
  });
});
