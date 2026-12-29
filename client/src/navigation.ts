import { getRoute } from "@shared/seo-routes";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { navigate as browserNavigate } from "wouter/use-browser-location";
import { isRouteReady, preloadRoute, routeFor, ROUTE_PATHS, savesData } from "./routes";

/**
 * Browser-only glue between the address bar and the on-demand pages in routes.tsx.
 *
 * Pages draw their own header and footer, so a "loading" placeholder between two
 * pages would blank the whole screen. Instead the router is told about a new address
 * only once that page's code has arrived: the address bar changes at once, the page
 * already on screen stays put, and then the new page replaces it in one step.
 * Everything that asks the router where it is (the active menu item, each page's
 * description) therefore always agrees with the page that is actually on screen.
 */

/** The path of the page on screen. It trails the address bar while a page loads. */
let shownPath = typeof window === "undefined" ? "/" : window.location.pathname;
/** The path the visitor asked for most recently. */
let wantedPath = shownPath;
const listeners = new Set<() => void>();

/**
 * How long a page's file may take before the address is loaded from the server
 * instead. Long on purpose: on a slow connection busy with pictures a file can take
 * several seconds and still arrive, and waiting for it beats starting over. This is
 * for a request that has hung, where a fresh page load at least shows the browser
 * working and may get through.
 */
const STALL_MS = 15000;

/** The page being waited for, if any. Replaced or cleared when the visitor moves on. */
type Wait = { path: string; timer: number };
let wait: Wait | null = null;

function stopWaiting(): void {
  if (wait) window.clearTimeout(wait.timer);
  wait = null;
}

/** Set when the page about to be drawn was opened by a link, not by Back or Forward. */
let openAtTop = false;

function show(path: string, byLink: boolean): void {
  shownPath = path;
  openAtTop = byLink;
  listeners.forEach((listener) => listener());
}

/**
 * The tab title follows the address, not the page on screen. Each page sets the same
 * title itself once it is drawn (hooks/useSeo.ts, from the same table); doing it here
 * as well, the moment the address has changed, means the two never disagree while a
 * page's file is on its way, so anything that reads the title once this code has
 * handled the address change gets the right one. Never before the address changes:
 * the browser files a title under the history entry that is current, so setting it
 * early renames the page being left in the Back list and in History.
 */
function setTitleFor(pathname: string): void {
  const route = routeFor(pathname);
  if (route) document.title = getRoute(route).title;
}

function onAddressChange(event?: Event): void {
  const next = window.location.pathname;
  if (next === wantedPath && (next === shownPath || wait?.path === next)) return;
  // The visitor has moved again. That cancels a page load that was under way, so a
  // later page that will not load may ask for one of its own (see loadFromServer).
  leaving = false;
  wantedPath = next;
  stopWaiting();
  setTitleFor(next);
  if (next === shownPath) return;

  const byLink = event?.type === "pushState" || event?.type === "replaceState";
  if (event?.type === "popstate") returnInOneStep();
  if (isRouteReady(next)) {
    show(next, byLink);
    return;
  }
  // Back or Forward to a page that still has to load: the browser puts the scroll
  // position back right now, against the page that is still on screen, which may be
  // shorter. Keep the position saved for this entry and apply it to the right page.
  const scrollTo = event?.type === "popstate" ? savedScroll() : null;
  waitFor(next, byLink, event?.type === "pushState", scrollTo);
}

function waitFor(path: string, byLink: boolean, pushed: boolean, scrollTo: number | null): void {
  const ticket: Wait = {
    path,
    timer: window.setTimeout(() => {
      if (wait === ticket) giveUp(pushed);
    }, STALL_MS),
  };
  wait = ticket;
  preloadRoute(path).then(
    () => {
      // The visitor may have gone somewhere else while this page was loading.
      if (wait !== ticket) return;
      stopWaiting();
      show(path, byLink);
      if (scrollTo !== null) {
        // In one step. The site scrolls smoothly by default, which would make the page
        // glide to the position instead of opening there.
        window.requestAnimationFrame(() =>
          window.scrollTo({ left: window.scrollX, top: scrollTo, behavior: "instant" as ScrollBehavior }),
        );
      }
    },
    () => {
      if (wait === ticket) giveUp(pushed);
    },
  );
}

/**
 * The page asked for did not arrive. With a connection, load the address from the
 * server. Without one that would swap the page being read for the browser's
 * "no internet" page, so keep it: a link's new address is taken back, and after
 * Back or Forward the page loads when the connection returns (see onOnline).
 */
function giveUp(pushed: boolean): void {
  stopWaiting();
  if (window.navigator.onLine !== false) {
    loadFromServer();
    return;
  }
  if (pushed) window.history.back();
}

/**
 * Coming Back from another site, the browser may thaw this page exactly as it was
 * left instead of loading it again. A page file it was waiting for then may never
 * arrive, so do not sit out the rest of the stall timer: load the address now.
 */
function onPageShow(event: PageTransitionEvent): void {
  if (!event.persisted) return;
  leaving = false;
  if (wait) giveUp(false);
}

function onOnline(): void {
  const next = window.location.pathname;
  if (!wait && next === wantedPath && next !== shownPath) {
    if (isRouteReady(next)) show(next, false);
    else waitFor(next, false, false, null);
  }
  warmUpOtherRoutes();
}

// wouter makes history.pushState and history.replaceState announce themselves with
// events of the same name. This is the same set of events its own hook listens to.
const ADDRESS_EVENTS = ["popstate", "pushState", "replaceState", "hashchange"];

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    for (const event of ADDRESS_EVENTS) window.addEventListener(event, onAddressChange);
    window.addEventListener("online", onOnline);
    window.addEventListener("pageshow", onPageShow);
    // Catch a change made between the first render and this subscription.
    onAddressChange();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      for (const event of ADDRESS_EVENTS) window.removeEventListener(event, onAddressChange);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pageshow", onPageShow);
    }
  };
}

const getShownPath = (): string => shownPath;

/* ------------------------------------------------------------------ */
/* Moving to another address                                           */
/* ------------------------------------------------------------------ */

/** Where a history entry keeps the scroll position its page was left at. */
const SCROLL_KEY = "jmScrollY";

/**
 * Note the scroll position on the history entry being left, without telling the
 * router (the prototype's replaceState is the browser's own; wouter only wraps the
 * one on the history object). Only when the page on screen belongs to this entry.
 */
function rememberScroll(): void {
  if (window.location.pathname !== shownPath) return;
  try {
    const state: unknown = window.history.state;
    if (state !== null && (typeof state !== "object" || Array.isArray(state))) return;
    History.prototype.replaceState.call(
      window.history,
      { ...(state as Record<string, unknown> | null), [SCROLL_KEY]: Math.round(window.scrollY) },
      "",
      // No address given: the entry keeps the one it has.
    );
  } catch {
    // Browsers cap how often history may be written. Losing one note is harmless.
  }
}

function savedScroll(): number | null {
  const state: unknown = window.history.state;
  if (state === null || typeof state !== "object") return null;
  const y = (state as Record<string, unknown>)[SCROLL_KEY];
  return typeof y === "number" ? y : null;
}

/**
 * What links call. The same as wouter's own, except:
 *  - a link to the address already in the address bar replaces the entry instead of
 *    adding one, as a browser does for a plain link. While a page's file is on its
 *    way a second tap on the same link would otherwise leave a Back press that
 *    changes nothing;
 *  - a link to the page already on screen goes to its top, also when the address differs
 *    after the path (?fbclid=... from an ad) or another page was still on its way;
 *  - the scroll position is noted on the entry being left (see onAddressChange).
 * The title follows once the address has changed (see setTitleFor).
 */
const navigate: typeof browserNavigate = (to, options) => {
  const here = window.location;
  const target = new URL(String(to), here.href);
  if (target.origin !== here.origin) {
    browserNavigate(to, options);
    return;
  }
  const same =
    target.pathname === here.pathname && target.search === here.search && target.hash === here.hash;
  // Noted now: the call below can change which page is on screen.
  const onScreen = target.pathname === shownPath;
  if (!same && !options?.replace) rememberScroll();
  browserNavigate(to, same ? { ...options, replace: true } : options);
  if (onScreen) scrollToStart();
};

/**
 * Where a page opened by a link starts: at its top, or at the part the address names
 * after a #. In one step, because the site scrolls smoothly by default and the new
 * page would otherwise be seen gliding up from wherever the last one was left.
 */
function scrollToStart(): void {
  const behavior = "instant" as ScrollBehavior;
  const part = document.getElementById(window.location.hash.slice(1));
  if (part) part.scrollIntoView({ block: "start", behavior });
  else window.scrollTo({ left: 0, top: 0, behavior });
}

/**
 * On Back and Forward the browser itself puts the scroll position back, but it follows
 * the site's smooth scrolling, so a page would open at its top and glide down to where
 * the visitor was. Switch smooth scrolling off until that has happened.
 */
let smoothAgain = 0;
function returnInOneStep(): void {
  const root = document.documentElement;
  root.style.scrollBehavior = "auto";
  window.clearTimeout(smoothAgain);
  smoothAgain = window.setTimeout(() => {
    root.style.scrollBehavior = "";
  }, 500);
}

/**
 * Sits next to the app in main.tsx. Once a page opened by a link has been drawn, and
 * before the browser paints it, move to its start. Back and Forward are left to the
 * browser, which returns to where the visitor was.
 */
export function OpenAtTop(): null {
  const path = useSyncExternalStore(subscribe, getShownPath, getShownPath);
  useLayoutEffect(() => {
    if (!openAtTop) return;
    openAtTop = false;
    scrollToStart();
  }, [path]);
  return null;
}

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
 * If the page that load brings cannot fetch its own file either, it gets one more
 * try (retryFirstLoad) and then stops, so a file that is truly gone cannot turn into
 * an endless reload.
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

/** True once this page has asked the browser to load an address from the server. */
let leaving = false;

/**
 * Load the address in the address bar from the server, in place of this entry.
 *
 * Replacing an address that has a # in it with itself is only a jump inside the page:
 * nothing loads, the browser reports an address change, and this code would be back
 * here at once, for ever. Reload handles that case. And ask only once for the same
 * move: the flag holds until the visitor moves again (onAddressChange) or the page
 * is thawed from the back-forward cache (onPageShow), either of which means the load
 * that was asked for is no longer coming.
 */
function loadFromServer(): void {
  if (leaving) return;
  leaving = true;
  if (window.location.href.includes("#")) window.location.reload();
  else window.location.replace(window.location.href);
}

/**
 * Fetch this page's script files again, past the browser's own copies. Files under
 * /assets are served with a one-year "never changes" header, and that header can
 * also land on a "not found" answer: a tab that asked for a file while another
 * release was live keeps that answer, and a plain reload would reuse it for a year
 * even after the file is back. Asking again replaces the kept answer.
 */
async function refetchPageFiles(): Promise<void> {
  const links = document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"]');
  const fetches = Array.from(links, (link) =>
    fetch(link.href, { cache: "reload" }).then((response) => response.arrayBuffer()),
  );
  // Never hold the reload for long: it is the retry that matters.
  await Promise.race([
    Promise.allSettled(fetches),
    new Promise((resolve) => window.setTimeout(resolve, 4000)),
  ]);
}

/**
 * The page asked for on the way in would not load. Fetch its files afresh and load
 * the page once more. If a retry was already made in this tab since the app last
 * started, stop, whatever the address: a second page that fails gets no retry of its
 * own, which is the price of a rule that can never turn into a reload loop. Resolves
 * to true when a reload is under way.
 */
export async function retryFirstLoad(): Promise<boolean> {
  const path = window.location.pathname;
  // Without storage there is no way to know a retry already happened, so do not risk it.
  if (readRetry() !== null) return false;
  if (!writeRetry(path)) return false;
  await refetchPageFiles();
  window.location.reload();
  return true;
}

/** The app is up. Forget any earlier retry so a later failure gets its one retry too. */
export function clearRetry(): void {
  if (readRetry()) writeRetry(null);
}

/**
 * The text that came with the HTML is all visible, but every picture in it is a blank
 * stand-in followed by the real tag inside a <noscript>, so that no picture downloads
 * ahead of the app (holdBackImage in scripts/prerender-seo.ts). When the app cannot
 * start, or is taking far too long, put the real ones in. A browser that runs
 * JavaScript keeps what is inside <noscript> as plain text, so the tag is read back
 * from that text.
 */
export function showBakedPictures(): void {
  // Without a connection they could not download and would show as broken marks, so
  // they stay blank until this runs again with one.
  if (window.navigator.onLine === false) return;
  document.querySelectorAll("#root img[data-stand-in]").forEach((standIn) => {
    const kept = standIn.nextElementSibling;
    if (!kept || kept.tagName !== "NOSCRIPT") return;
    const holder = document.createElement("template");
    holder.innerHTML = kept.textContent ?? "";
    const picture = holder.content.querySelector("img");
    if (!picture) return;
    standIn.replaceWith(picture);
    kept.remove();
  });
}

/**
 * A frame in that text (the booking box on the contact page) was left without its
 * address so it would not load twice, once here and once when the app starts. Only
 * for a page whose app is not coming at all: give the frame its address.
 */
export function showBakedFrames(): void {
  document.querySelectorAll<HTMLIFrameElement>("#root iframe[data-src]").forEach((frame) => {
    const address = frame.getAttribute("data-src");
    if (address) frame.src = address;
  });
}

/* ------------------------------------------------------------------ */
/* Fetching pages ahead of a visit                                     */
/* ------------------------------------------------------------------ */

/**
 * A press or touch on a link to one of our pages starts that page's download, a
 * moment before the click that follows it. For a mouse, so does pointing at the link
 * or reaching it with the keyboard, unless the visitor asked their browser to save data.
 */
function onLinkIntent(event: Event): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const link = target.closest("a[href]");
  if (!(link instanceof HTMLAnchorElement)) return;
  if (link.origin !== window.location.origin || link.hasAttribute("download")) return;
  if (link.target && link.target !== "_self") return;
  // A failure is dealt with if the visitor does follow the link.
  preloadRoute(link.pathname).catch(() => {});
}

export function watchLinks(): void {
  const quiet = { capture: true, passive: true };
  document.addEventListener("pointerdown", onLinkIntent, quiet);
  if (savesData()) return;
  document.addEventListener("mouseover", onLinkIntent, quiet);
  document.addEventListener("focusin", onLinkIntent, quiet);
}

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
};

/**
 * Run something when the browser has a quiet moment. Safari cannot say when that is,
 * so there it is a short pause instead: long enough to let a tap or a scroll through
 * between two page files, short enough that all of them are in within a few seconds.
 */
function whenIdle(callback: () => void): void {
  const idle = (window as IdleWindow).requestIdleCallback;
  if (idle) idle.call(window, callback, { timeout: 4000 });
  else window.setTimeout(callback, 50);
}

let warming = false;
let warmAgain = false;

/**
 * Once the first page has finished loading and the browser has nothing to do, fetch
 * the other pages one at a time so moving around the site is instant. A visitor who
 * has asked their browser to save data is left alone: their pages load when asked for.
 * Stops when the connection drops and starts again when it returns (onOnline).
 */
export function warmUpOtherRoutes(): void {
  if (savesData()) return;
  if (warming) {
    warmAgain = true;
    return;
  }
  if (window.navigator.onLine === false) return;

  const queue = ROUTE_PATHS.filter((path) => !isRouteReady(path));
  if (queue.length === 0) return;
  warming = true;
  const finish = (): void => {
    warming = false;
    if (warmAgain) {
      warmAgain = false;
      warmUpOtherRoutes();
    }
  };
  const next = (): void => {
    const path = queue.shift();
    if (!path) {
      finish();
      return;
    }
    // A page that fails here is not a problem yet. It is tried again when asked for.
    preloadRoute(path).then(
      () => whenIdle(next),
      () => (window.navigator.onLine === false ? finish() : whenIdle(next)),
    );
  };
  const start = (): void => whenIdle(next);

  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
}
