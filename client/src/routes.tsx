import { type RoutePath } from "@shared/seo-routes";
import { useEffect, useState, type ComponentType } from "react";

/**
 * Every routed page loads on demand, so a visitor downloads the shared core plus
 * the page they asked for, not the code for all the other pages.
 *
 * The route LIST lives in shared/seo-routes.ts. It is the single source of truth for
 * routing, per-route <head> metadata, the prerendered HTML files and sitemap.xml.
 *
 * This map only binds each path to the file that holds its page. Because it is typed
 * `Record<RoutePath, ...>`, TypeScript fails the build if a route is added to
 * SITE_ROUTES without a page here, or a page is added here without a SITE_ROUTES
 * entry, the "forgot to update the other file" hard-404 cannot happen.
 *
 * Keep each line in the shape  "/path": () => import("./pages/File"),
 * scripts/prerender-seo.ts reads this file to find which script each route needs, so
 * it can tell the browser to fetch it alongside the main one. The build fails loudly
 * if it cannot match a route.
 */
type PageModule = { default: ComponentType };

const LOADERS: Record<RoutePath, () => Promise<PageModule>> = {
  "/": () => import("./pages/Home"),
  "/about": () => import("./pages/About"),
  "/buy-box": () => import("./pages/BuyBox"),
  "/submit-deal": () => import("./pages/SubmitDeal"),
  "/resources": () => import("./pages/Resources"),
  "/contact": () => import("./pages/Contact"),
  "/privacy": () => import("./pages/Privacy"),
  "/collaborate": () => import("./pages/Collaborate"),
  "/contractors": () => import("./pages/Contractors"),
  "/mediakit": () => import("./pages/MediaKit"),
  "/househackingguide": () => import("./pages/HouseHackingGuide"),
  "/tools": () => import("./pages/tools/ToolsHub"),
  "/house-hack-calculator": () => import("./pages/tools/HouseHackCalculator"),
  "/mao-calculator": () => import("./pages/tools/MaoCalculator"),
  "/did-you-really-win": () => import("./pages/tools/DidYouReallyWin"),
  "/rehab-estimator": () => import("./pages/tools/RehabEstimator"),
  "/dscr-calculator": () => import("./pages/tools/DscrCalculator"),
  "/what-you-are-sitting-on": () => import("./pages/tools/SittingOn"),
};

/**
 * The address the browser loaded this document at, or null at build time. This file
 * is part of the core script, which runs before anything can change the address, so
 * the value is right no matter when a page's own file arrives. A page file must not
 * read the address for this itself: it may only load after a link has been followed,
 * and would then take the page being opened for the page that was landed on.
 */
export const LANDING_PATH: string | null =
  typeof window === "undefined" ? null : window.location.pathname;

/** Pages that have finished loading, by route path. */
const loaded = new Map<RoutePath, ComponentType>();
/** Loads in flight, so two requests for one page share one download. */
const loading = new Map<RoutePath, Promise<void>>();

/**
 * The route an address belongs to, or null when it is not one of ours (the 404
 * view, which ships in the core). Mirrors how the router matches a path: case does
 * not matter and one trailing slash is allowed.
 */
export function routeFor(pathname: string): RoutePath | null {
  let path = pathname;
  try {
    path = decodeURI(path);
  } catch {
    // Not valid percent-encoding. Match on the raw text, as the router does.
  }
  path = path.toLowerCase();
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return Object.prototype.hasOwnProperty.call(LOADERS, path) ? (path as RoutePath) : null;
}

/** True when the page for this address can be drawn right now without waiting. */
export function isRouteReady(pathname: string): boolean {
  const route = routeFor(pathname);
  return route === null || loaded.has(route);
}

/**
 * Load the page for an address. Resolves once it can be drawn, straight away for a
 * page that is already loaded or an address that is not one of ours. Rejects if the
 * page's file cannot be fetched, and forgets the attempt so a later try starts clean.
 */
export function preloadRoute(pathname: string): Promise<void> {
  const route = routeFor(pathname);
  if (route === null || loaded.has(route)) return Promise.resolve();

  let pending = loading.get(route);
  if (!pending) {
    pending = LOADERS[route]().then(
      (page) => {
        loaded.set(route, page.default);
        loading.delete(route);
      },
      (error: unknown) => {
        loading.delete(route);
        throw error;
      },
    );
    loading.set(route, pending);
  }
  return pending;
}

/** True when the visitor has asked their browser to use less data. */
export function savesData(): boolean {
  if (typeof navigator === "undefined") return false;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return connection?.saveData === true;
}

/**
 * Start fetching several pages ahead of a likely visit (the phone menu has just
 * opened, say). Quiet: a page that fails here is tried again when it is asked for.
 * A visitor who has asked their browser to save data is left alone.
 */
export function preloadRoutes(paths: readonly string[]): void {
  if (savesData()) return;
  for (const path of paths) preloadRoute(path).catch(() => {});
}

/** Every route path, in the order the loaders are listed. */
export const ROUTE_PATHS = Object.keys(LOADERS) as RoutePath[];

/**
 * Draws the loaded page for a route. Whoever shows a route loads it first (main.tsx
 * before the first render, navigation.ts before it lets the router move on, and
 * entry-server.tsx before the build-time render), so the page is here already and
 * there is never a loading state to show. The effect is only a safety net for a
 * caller that skipped that step.
 */
export function RoutePage({ path }: { path: RoutePath }) {
  const [, redraw] = useState(0);
  const Page = loaded.get(path);

  useEffect(() => {
    if (Page) return;
    let live = true;
    preloadRoute(path).then(
      () => {
        if (live) redraw((n) => n + 1);
      },
      () => {
        // Nothing to draw. navigation.ts handles a page file that will not load.
      },
    );
    return () => {
      live = false;
    };
  }, [Page, path]);

  return Page ? <Page /> : null;
}
