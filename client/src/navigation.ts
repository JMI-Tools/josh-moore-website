import { useSyncExternalStore } from "react";
import { navigate } from "wouter/use-browser-location";
import { isRouteReady, preloadRoute, ROUTE_PATHS } from "./routes";

/**
 * Browser-only glue between the address bar and the on-demand pages in routes.tsx.
 *
 * Pages draw their own header and footer, so a "loading" placeholder between two
 * pages would blank the whole screen. Instead the router is told about a new address
 * only once that page's code has arrived: the address bar changes at once, the page
 * already on screen stays put, and then the new page replaces it in one step.
 * Everything that asks the router where it is (the active menu item, each page's
 * title and description, the calculators' jump to the top) therefore always agrees
 * with the page that is actually on screen.
 */

/** The path of the page on screen. It trails the address bar while a page loads. */
let shownPath = typeof window === "undefined" ? "/" : window.location.pathname;
/** The path the visitor asked for most recently. */
let wantedPath = shownPath;
const listeners = new Set<() => void>();

function show(path: string): void {
  shownPath = path;
  listeners.forEach((listener) => listener());
}

function onAddressChange(): void {
  const next = window.location.pathname;
  if (next === wantedPath) return;
  wantedPath = next;
  if (next === shownPath) return;

  if (isRouteReady(next)) {
    show(next);
    return;
  }
  preloadRoute(next).then(
    () => {
      // The visitor may have gone somewhere else while this page was loading.
      if (wantedPath === next && shownPath !== next) show(next);
    },
    () => {
      if (wantedPath === next) loadFromServer();
    },
  );
}

// wouter makes history.pushState and history.replaceState announce themselves with
// events of the same name. This is the same set of events its own hook listens to.
const ADDRESS_EVENTS = ["popstate", "pushState", "replaceState", "hashchange"];

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    for (const event of ADDRESS_EVENTS) window.addEventListener(event, onAddressChange);
    // Catch a change made between the first render and this subscription.
    onAddressChange();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      for (const event of ADDRESS_EVENTS) window.removeEventListener(event, onAddressChange);
    }
  };
}

const getShownPath = (): string => shownPath;

/** Location hook for wouter's <Router hook={...}>. Used in main.tsx only. */
export function useShownLocation(): [string, typeof navigate] {
  return [useSyncExternalStore(subscribe, getShownPath, getShownPath), navigate];
}

/* ------------------------------------------------------------------ */
/* A page file that will not load                                      */
/* ------------------------------------------------------------------ */

/**
 * After a new version of the site goes out, a tab left open on the old one asks for
 * page files that no longer exist. The fix is to load the address the visitor asked
 * for from the server, which brings the new version with it.
 *
 * One address is only ever sent back to the server once in a row. The mark below is
 * set before that load and cleared when a page next starts up properly, so a file
 * that is truly gone cannot turn into an endless reload.
 */
const RETRY_KEY = "jm:page-reload";

function readRetry(): string | null | undefined {
  try {
    return window.sessionStorage.getItem(RETRY_KEY);
  } catch {
    // Storage is switched off. undefined tells the caller no mark can be kept.
    return undefined;
  }
}

function writeRetry(path: string | null): boolean {
  try {
    if (path === null) window.sessionStorage.removeItem(RETRY_KEY);
    else window.sessionStorage.setItem(RETRY_KEY, path);
    return true;
  } catch {
    return false;
  }
}

/** Load the address in the address bar from the server, in place of this entry. */
function loadFromServer(): void {
  writeRetry(window.location.pathname);
  window.location.replace(window.location.href);
}

/**
 * The page asked for on the way in would not load. Try the server once more; if that
 * was already done for this address, stop and leave the page text that came with the
 * HTML on screen. Returns true when a reload is under way.
 */
export function retryFirstLoad(): boolean {
  const path = window.location.pathname;
  // Without storage there is no way to know a retry already happened, so do not risk it.
  if (readRetry() !== null) return false;
  if (!writeRetry(path)) return false;
  window.location.reload();
  return true;
}

/** The app is up. Forget any earlier retry so a later failure gets its one retry too. */
export function clearRetry(): void {
  if (readRetry()) writeRetry(null);
}

/* ------------------------------------------------------------------ */
/* Warm-up                                                             */
/* ------------------------------------------------------------------ */

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
};

function whenIdle(callback: () => void): void {
  const idle = (window as IdleWindow).requestIdleCallback;
  if (idle) idle.call(window, callback, { timeout: 4000 });
  else window.setTimeout(callback, 1500);
}

/**
 * Once the first page has finished loading and the browser has nothing to do, fetch
 * the other pages one at a time so moving around the site is instant. A visitor who
 * has asked their browser to save data is left alone: their pages load when asked for.
 */
export function warmUpOtherRoutes(): void {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return;

  const queue = ROUTE_PATHS.filter((path) => !isRouteReady(path));
  const next = (): void => {
    const path = queue.shift();
    if (!path) return;
    // A page that fails here is not a problem yet. It is tried again when asked for.
    preloadRoute(path).then(
      () => whenIdle(next),
      () => whenIdle(next),
    );
  };
  const start = (): void => whenIdle(next);

  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
}
