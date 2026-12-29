import { renderToString } from "react-dom/server";
import { Router } from "wouter";
import App from "./App";
import { preloadRoute } from "./routes";

/**
 * Build-time only. scripts/prerender-seo.ts loads the bundle made from this file
 * (dist/server, never shipped) and bakes each route's markup into its HTML file,
 * so a crawler that does not run JavaScript still reads the whole page.
 *
 * This is the same tree main.tsx mounts, minus the tRPC and React Query providers:
 * no routed page reads from them while rendering. If one ever does, add them here.
 * The browser still mounts with createRoot in main.tsx and replaces this markup.
 *
 * Pages load on demand (routes.tsx), so the page is loaded first and then rendered
 * in one pass, the same order main.tsx follows in the browser.
 */
export async function render(path: string): Promise<string> {
  await preloadRoute(path);
  return renderToString(
    <Router ssrPath={path}>
      <App />
    </Router>,
  );
}
