import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { SITE_ROUTES } from "@shared/seo-routes";
import { useEffect } from "react";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import { markArrived, RoutePage } from "./routes";

/**
 * The route LIST lives in shared/seo-routes.ts. It is the single source of truth for
 * routing, per-route <head> metadata, the prerendered HTML files and sitemap.xml.
 *
 * The page behind each path is bound in routes.tsx, in a map typed
 * `Record<RoutePath, ...>`, so TypeScript fails the build if a route is added to
 * SITE_ROUTES without a page there, or a page is added there without a SITE_ROUTES
 * entry. Each page loads on demand; see routes.tsx for why no loading state shows.
 *
 * "/404" is deliberately NOT in the table: it must not be prerendered, indexed or
 * listed in the sitemap, so it is wired up by hand below. Its page stays in the
 * core script so it can always be drawn.
 */
function Router() {
  return (
    <Switch>
      {SITE_ROUTES.map((route) => (
        <Route key={route.path} path={route.path}>
          <RoutePage path={route.path} />
        </Route>
      ))}
      <Route path="/404" component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  // Runs once, after the first page is on screen.
  useEffect(markArrived, []);

  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light">
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
