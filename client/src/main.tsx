import { trpc } from "@/lib/trpc";
import { UNAUTHED_ERR_MSG } from '@shared/const';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import { Router } from "wouter";
import App from "./App";
import { getLoginUrl } from "./const";
import {
  clearRetry,
  retryFirstLoad,
  showBakedFrames,
  showBakedText,
  useShownLocation,
  warmUpOtherRoutes,
  watchLinks,
} from "./navigation";
import { preloadRoute } from "./routes";
// All styles ship as one file. The press kit page's two style files have always come
// before the site's own in that file, and later rules win ties, so keep that order:
// these two imports stay above index.css, in this order. (The press kit's own files
// import them as well; each is only included once.)
import "./components/story-experience.css";
import "./pages/media-kit.css";
import "./index.css";

const queryClient = new QueryClient();

const redirectToLoginIfUnauthorized = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  if (typeof window === "undefined") return;

  const isUnauthorized = error.message === UNAUTHED_ERR_MSG;

  if (!isUnauthorized) return;

  window.location.href = getLoginUrl();
};

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.query.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Query Error]", error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.mutation.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Mutation Error]", error);
  }
});

const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      fetch(input, init) {
        return globalThis.fetch(input, {
          ...(init ?? {}),
          credentials: "include",
        });
      },
    }),
  ],
});

/** How long this page's own code may take before the text in the HTML is shown as is. */
const SLOW_START_MS = 4000;

/**
 * The HTML arrives with the page's full text already in it. Wait for this page's own
 * code before the first render, so that render has the whole page and swaps the text
 * for the live app in one step. The page's script is requested alongside this one
 * (scripts/prerender-seo.ts adds the links), so the wait is short.
 *
 * Parts of that text are baked hidden, waiting for the app to fade them in. If the
 * app is slow to start or cannot start at all, show them (showBakedText) so the
 * visitor is never left with a page that is mostly blank.
 */
async function start(): Promise<void> {
  const slowStart = window.setTimeout(showBakedText, SLOW_START_MS);
  try {
    await preloadRoute(window.location.pathname);
  } catch (error) {
    window.clearTimeout(slowStart);
    if (window.navigator.onLine === false) {
      // No connection. A reload would swap the text for the browser's "no internet"
      // page, so keep the text and start the app when the connection returns.
      showBakedText();
      window.addEventListener("online", () => void start(), { once: true });
      return;
    }
    // The page's file would not load. Fetch it afresh and load the page again, once.
    if (await retryFirstLoad()) return;
    // That was already tried. Leave the text that came with the HTML on screen, all
    // of it. Its links are plain links, so the rest of the site is one tap away.
    showBakedText();
    showBakedFrames();
    // After a reload, Back and Forward between addresses this tab reached without a
    // page load only change the address bar. With no app to act on that, load the
    // new address. (A jump to a heading on this page fires the same event; skip it.)
    const stuckOn = window.location.pathname;
    window.addEventListener("popstate", () => {
      if (window.location.pathname !== stuckOn) window.location.reload();
    });
    console.error("[page load]", error);
    return;
  }
  window.clearTimeout(slowStart);

  createRoot(document.getElementById("root")!).render(
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <Router hook={useShownLocation}>
          <App />
        </Router>
      </QueryClientProvider>
    </trpc.Provider>
  );

  clearRetry();
  watchLinks();
  warmUpOtherRoutes();
}

void start();
