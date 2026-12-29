import { trpc } from "@/lib/trpc";
import { UNAUTHED_ERR_MSG } from '@shared/const';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import { Router } from "wouter";
import App from "./App";
import { getLoginUrl } from "./const";
import { clearRetry, retryFirstLoad, useShownLocation, warmUpOtherRoutes } from "./navigation";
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

/**
 * The HTML arrives with the page's full text already in it. Wait for this page's own
 * code before the first render, so that render has the whole page and swaps the text
 * for the live app in one step. The page's script is requested alongside this one
 * (scripts/prerender-seo.ts adds the links), so the wait is short.
 */
async function start(): Promise<void> {
  try {
    await preloadRoute(window.location.pathname);
  } catch (error) {
    // The page's file would not load. Ask the server again, once. If that was
    // already tried, leave the text that came with the HTML on screen.
    if (!retryFirstLoad()) console.error("[page load]", error);
    return;
  }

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
  warmUpOtherRoutes();
}

void start();
