/**
 * Post-build step: turn the single Vite-built SPA shell into one real HTML file per
 * route, with that route's <title>, description, canonical and og tags AND the page's
 * full rendered text baked into the SOURCE HTML, then emit sitemap.xml from the same
 * table.
 *
 * Why this exists
 * ---------------
 * Crawlers' indexing pass and every link unfurler (LinkedIn, Facebook, X, Slack,
 * iMessage) read the raw HTML and never execute JavaScript. Serving one shared
 * index.html for all routes meant every URL advertised the homepage's title,
 * description, canonical and og:url — a self-canonicalisation that tells Google the
 * sub-pages are duplicates of "/", and a share card that shows homepage copy for the
 * lead-magnet page. Runtime `useSeo` cannot fix that; only bytes on the wire can.
 *
 * How it is served
 * ----------------
 * vercel.json sets `cleanUrls: true`, so Vercel serves dist/public/about.html at
 * /about straight off the filesystem — no rewrite list to keep in sync. Unknown
 * paths still miss the filesystem and get a real HTTP 404 with 404.html as the body.
 *
 * The page text
 * -------------
 * The shell's <div id="root"> is empty until JavaScript runs, so a crawler that does
 * not run JavaScript saw a blank page. `vite build --ssr src/entry-server.tsx` makes a
 * Node bundle of the app in dist/server (build-time only, never deployed). This script
 * loads it, renders every route to HTML and puts that markup inside the root div. The
 * browser still mounts the app with createRoot, which swaps the baked markup for the
 * live app in one step, so nothing changes for a visitor once JavaScript has loaded.
 *
 * The page's script
 * -----------------
 * Each page's code is its own file (client/src/routes.tsx). The main script would only
 * ask for it after it had downloaded and run itself, one after the other. So every
 * HTML file also gets <link rel="modulepreload"> tags for its own page's files, read
 * from the list `vite build` writes (dist/public/.vite/manifest.json), and the browser
 * fetches them at the same time as the main script. That list is deleted when this
 * script ends, whether it worked or not, so it is never published.
 *
 * Run: `tsx scripts/prerender-seo.ts` (wired into `pnpm build`, after both vite builds).
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  canonicalUrl,
  SITE_ROUTES,
  type RouteSeo,
} from "../shared/seo-routes.ts";
import { structuredDataScript } from "../shared/structured-data.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(repoRoot, "dist", "public");
const shellPath = path.join(outDir, "index.html");
const serverEntry = path.join(repoRoot, "dist", "server", "entry-server.js");
const clientRoot = path.join(repoRoot, "client");
const routesSource = path.join(clientRoot, "src", "routes.tsx");
const manifestDir = path.join(outDir, ".vite");
const manifestPath = path.join(manifestDir, "manifest.json");

/** A page with less visible text than this did not render properly. */
const MIN_WORDS = 150;

/**
 * The site header and footer are about 130 words by themselves, so the count above
 * can pass on a page that lost every section. This is the least text a page must have
 * outside those two. The shortest page today (/contact) has about 110.
 */
const MIN_BODY_WORDS = 60;

type RenderPage = (routePath: string) => string | Promise<string>;

/** Load the build-time renderer that `vite build --ssr src/entry-server.tsx` made. */
async function loadRenderer(): Promise<RenderPage> {
  if (!existsSync(serverEntry)) {
    throw new Error(
      `[prerender-seo] ${serverEntry} is missing. Run "vite build --ssr src/entry-server.tsx" ` +
        `before this script (pnpm build does it in the right order).`,
    );
  }
  // React picks its production build from this. Set it before React is loaded.
  process.env.NODE_ENV ||= "production";
  const mod = (await import(pathToFileURL(serverEntry).href)) as { render?: RenderPage };
  if (typeof mod.render !== "function") {
    throw new Error(`[prerender-seo] ${serverEntry} does not export render(path).`);
  }
  return mod.render;
}

/** Count the words a reader would see in a piece of rendered markup. */
function countWords(markup: string): number {
  const visible = markup
    // React puts an empty comment between two pieces of text that sit side by side.
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    // Keep "Josh&#x27;s" one word. Any other entity (an ampersand, say) is not a word.
    .replace(/&(?:#x27|#39|quot);/gi, "'")
    .replace(/&[a-z0-9#]+;/gi, " ");
  return visible.split(/\s+/).filter((word) => /[A-Za-z0-9]/.test(word)).length;
}

/** The markup without the site header (the first one) and the site footer (the last one). */
function withoutHeaderAndFooter(markup: string): string {
  const body = markup.replace(/<header\b[\s\S]*?<\/header>/i, " ");
  const footerStart = body.toLowerCase().lastIndexOf("<footer");
  if (footerStart === -1) return body;
  const footerEnd = body.toLowerCase().indexOf("</footer>", footerStart);
  return body.slice(0, footerStart) + (footerEnd === -1 ? "" : body.slice(footerEnd + "</footer>".length));
}

/**
 * Render one route and refuse to ship it if the result is not a real page. A route
 * that throws, falls through to the 404 view, or renders an empty shell would
 * otherwise deploy quietly and hand crawlers a blank page again.
 */
async function renderMarkup(
  render: RenderPage,
  route: RouteSeo,
): Promise<{ markup: string; words: number }> {
  let markup: string;
  try {
    markup = await render(route.path);
  } catch (error) {
    const reason = error instanceof Error ? error.stack ?? error.message : String(error);
    throw new Error(`[prerender-seo] Route "${route.path}" failed to render: ${reason}`);
  }

  const problems: string[] = [];
  if (!/<h1[\s>]/i.test(markup)) problems.push("it has no <h1>");
  if (!/<footer[\s>]/i.test(markup)) problems.push("it has no <footer>");
  const words = countWords(markup);
  if (words < MIN_WORDS) {
    problems.push(`it has ${words} words of text, fewer than the ${MIN_WORDS} required`);
  }
  const bodyWords = countWords(withoutHeaderAndFooter(markup));
  if (bodyWords < MIN_BODY_WORDS) {
    problems.push(
      `it has ${bodyWords} words outside the site header and footer, fewer than the ` +
        `${MIN_BODY_WORDS} required`,
    );
  }
  // This markup is what a visitor sees until the app starts, so none of it may be
  // waiting for the app to fade it in (client/src/components/site/Reveal.tsx).
  const hiddenBlocks = markup.match(/\sstyle="[^"]*opacity:\s*0(?:;|")/gi)?.length ?? 0;
  if (hiddenBlocks > 0) problems.push(`it has ${hiddenBlocks} blocks that start out invisible`);
  if (problems.length > 0) {
    throw new Error(
      `[prerender-seo] Route "${route.path}" (${route.file}) did not render as a full page: ` +
        `${problems.join("; ")}. Fix the page so it renders without a browser ` +
        `(see client/src/entry-server.tsx) before deploying.`,
    );
  }
  return { markup: disarm(markup), words };
}

/**
 * A blank picture that asks the network for nothing. Given the real picture's size it
 * takes up the same room, so the page does not move when the app mounts.
 */
function blankImage(width: string | undefined, height: string | undefined): string {
  const size = width && height ? `width='${width}' height='${height}'` : "width='1' height='1'";
  return `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' ${size}/%3E`;
}

/**
 * One baked <img> becomes two tags:
 *  - a blank stand-in with the same class and size, which holds the layout;
 *  - the real tag inside <noscript>, for a crawler or a visitor that does not run
 *    JavaScript. A browser that runs JavaScript never loads what is in <noscript>.
 * client/index.html hides the stand-ins when JavaScript is off.
 */
function holdBackImage(tag: string): string {
  const width = tag.match(/\swidth="(\d+)"/i)?.[1];
  const height = tag.match(/\sheight="(\d+)"/i)?.[1];
  const standIn = tag
    .replace(/\s(?:src|srcset|sizes|alt|fetchpriority|loading)="[^"]*"/gi, "")
    .replace(/^<img\b/i, `<img src="${blankImage(width, height)}" alt="" data-stand-in=""`);
  return `${standIn}<noscript>${tag}</noscript>`;
}

/**
 * The baked markup is there to be read. The app replaces all of it the moment it
 * mounts, but some things in it would act before then, so switch them off:
 *  - an <img src>, and the image preload link React adds for it, would start
 *    downloading before the app's script and share the connection with it. On a slow
 *    connection that made the app start seconds later than it did with an empty page.
 *    The live site asks for no picture until the app has mounted; keep it that way;
 *  - an <iframe src> would load its page (the booking widget, the guide PDF), and then
 *    load it a second time when the app mounts its own copy;
 *  - a hidden <input> has nothing to read, and one of them holds the time the page was
 *    rendered, which made that page's file different on every build;
 *  - anything typed into an <input> or <textarea> before the app mounts is lost when
 *    the app replaces it, so they are read-only until then;
 *  - a <form> sent before the app mounts would reload the page with whatever was
 *    typed (name, email, phone) in the address bar. A form whose method is "dialog"
 *    and that is not inside a <dialog> does nothing when sent, with or without
 *    JavaScript.
 */
function disarm(markup: string): string {
  return markup
    .replace(/<link\b[^>]*>/gi, (tag) =>
      /\srel="preload"/i.test(tag) && /\sas="image"/i.test(tag) ? "" : tag,
    )
    .replace(/<img\b[^>]*>/gi, holdBackImage)
    .replace(/<iframe\b([^>]*?)\ssrc=/gi, "<iframe$1 data-src=")
    .replace(/<input\b[^>]*\stype="hidden"[^>]*>/gi, "")
    .replace(/<(?:input|textarea)\b[^>]*>/gi, (tag) =>
      /\stype="(?:checkbox|radio|range|file|color|button|submit|reset|image)"/i.test(tag)
        ? tag // read-only means nothing on these
        : tag.replace(/^<(input|textarea)\b/i, '<$1 readonly=""'),
    )
    .replace(/<form\b/gi, '<form method="dialog"');
}

/** One entry of the file list `vite build` writes. Only the fields used here. */
interface ManifestEntry {
  file: string;
  isEntry?: boolean;
  isDynamicEntry?: boolean;
  /** Keys of the entries this one needs before it can run. */
  imports?: string[];
}
type Manifest = Record<string, ManifestEntry>;

function loadManifest(): Manifest {
  if (!existsSync(manifestPath)) {
    throw new Error(
      `[prerender-seo] ${manifestPath} is missing. It is written by "vite build" ` +
        `(build.manifest in vite.config.ts) and deleted by this script, so run the ` +
        `whole build again (pnpm build does it in the right order).`,
    );
  }
  return JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
}

/** An entry's own file and every file it needs first, needed-first, without repeats. */
function filesFor(manifest: Manifest, key: string, into: string[] = [], seen = new Set<string>()): string[] {
  if (seen.has(key)) return into;
  seen.add(key);
  const entry = manifest[key];
  if (!entry) {
    throw new Error(`[prerender-seo] The build's file list has no entry "${key}".`);
  }
  for (const needed of entry.imports ?? []) filesFor(manifest, needed, into, seen);
  if (!into.includes(entry.file)) into.push(entry.file);
  return into;
}

/**
 * Which source file holds each route's page, read from the loader map in
 * client/src/routes.tsx (lines shaped  "/path": () => import("./pages/File"), ).
 * Keyed the way the build's file list is: relative to client/, forward slashes.
 */
function pageSources(): Map<string, string> {
  const source = readFileSync(routesSource, "utf8");
  const sources = new Map<string, string>();
  for (const match of source.matchAll(/^\s*"([^"]+)":\s*\(\)\s*=>\s*import\("([^"]+)"\)/gm)) {
    const [, routePath, specifier] = match;
    const base = path.resolve(path.dirname(routesSource), specifier);
    const file = [base, `${base}.tsx`, `${base}.ts`].find(
      (candidate) => path.extname(candidate) !== "" && existsSync(candidate),
    );
    if (!file) {
      throw new Error(
        `[prerender-seo] client/src/routes.tsx loads "${specifier}" for "${routePath}", ` +
          `but no such .tsx or .ts file exists.`,
      );
    }
    sources.set(routePath, path.relative(clientRoot, file).split(path.sep).join("/"));
  }
  return sources;
}

/**
 * For every route, the <link rel="modulepreload"> tags for the script files its page
 * needs beyond the ones the shell already asks for. Refuses to continue if a route
 * cannot be matched to a file, because that page would quietly go back to fetching
 * its code one file after another.
 */
function buildPreloadTags(shell: string): Map<string, string> {
  const manifest = loadManifest();
  const mainKeys = Object.keys(manifest).filter((key) => manifest[key].isEntry);
  if (mainKeys.length !== 1) {
    throw new Error(
      `[prerender-seo] Expected exactly 1 main script in the build's file list, found ${mainKeys.length}.`,
    );
  }
  const alreadyAsked = new Set(filesFor(manifest, mainKeys[0]));
  for (const file of alreadyAsked) {
    if (!shell.includes(`"/${file}"`)) {
      throw new Error(
        `[prerender-seo] dist/public/index.html does not ask for /${file}, which the main ` +
          `script needs. The build's file list and the HTML it wrote do not match.`,
      );
    }
  }

  const sources = pageSources();
  const tags = new Map<string, string>();
  for (const route of SITE_ROUTES) {
    const key = sources.get(route.path);
    if (!key) {
      throw new Error(
        `[prerender-seo] Could not find the loader for "${route.path}" in client/src/routes.tsx. ` +
          `Keep each line in the shape  "/path": () => import("./pages/File"),`,
      );
    }
    if (!manifest[key]?.isDynamicEntry) {
      throw new Error(
        `[prerender-seo] "${key}" (the page for "${route.path}") is not a separate script ` +
          `in the build's file list. Pages must be loaded with import() in client/src/routes.tsx only.`,
      );
    }
    const files = filesFor(manifest, key).filter((file) => !alreadyAsked.has(file));
    for (const file of files) {
      if (!/^assets\/[^/]+\.js$/.test(file) || !existsSync(path.join(outDir, file))) {
        throw new Error(
          `[prerender-seo] "${route.path}" needs "${file}", which is not a script under dist/public/assets.`,
        );
      }
    }
    tags.set(
      route.path,
      files.map((file) => `<link rel="modulepreload" crossorigin href="/${attr(file)}">`).join("\n    "),
    );
  }
  return tags;
}

/** Escape a value for use inside a double-quoted HTML attribute. */
function attr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Escape a value for use as HTML text content. */
function text(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Escape a value for use inside XML text (sitemap <loc>). */
function xml(value: string): string {
  return text(value).replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/**
 * Replace exactly one occurrence of `pattern`. Anything other than exactly one match
 * means client/index.html drifted from what this script expects, which would silently
 * ship wrong canonicals — so fail the build instead.
 */
function replaceOnce(
  html: string,
  pattern: RegExp,
  replacement: string,
  label: string,
  file: string,
): string {
  const matches = html.match(new RegExp(pattern.source, pattern.flags + "g"));
  const count = matches ? matches.length : 0;
  if (count !== 1) {
    throw new Error(
      `[prerender-seo] Expected exactly 1 "${label}" tag in ${file}, found ${count}. ` +
        `Fix the tag in client/index.html or the pattern in scripts/prerender-seo.ts. ` +
        `A count above 1 can also mean the page itself renders that tag: the page's ` +
        `markup is baked in before the head tags are rewritten, so that is caught here.`,
    );
  }
  return html.replace(pattern, () => replacement);
}

/** The tag `vite build` writes for the main script. */
const MAIN_SCRIPT = /<script type="module" crossorigin src="\/assets\/[^"]+\.js"><\/script>/;

function renderRoute(shell: string, route: RouteSeo, markup: string, preloadTags: string): string {
  const url = canonicalUrl(route.path);
  let html = shell;

  // First, so every head check below also proves the page markup did not bring a
  // second title, description, canonical or structured data block with it.
  html = replaceOnce(
    html,
    /<div id="root"><\/div>/,
    `<div id="root">${markup}</div>`,
    "empty root div",
    route.file,
  );

  html = replaceOnce(
    html,
    /<title>[\s\S]*?<\/title>/,
    `<title>${text(route.title)}</title>`,
    "<title>",
    route.file,
  );
  html = replaceOnce(
    html,
    /<meta name="description" content="[^"]*"\s*\/?>/,
    `<meta name="description" content="${attr(route.description)}" />`,
    "meta description",
    route.file,
  );
  html = replaceOnce(
    html,
    /<link rel="canonical" href="[^"]*"\s*\/?>/,
    `<link rel="canonical" href="${attr(url)}" />`,
    "link canonical",
    route.file,
  );
  html = replaceOnce(
    html,
    /<meta property="og:url" content="[^"]*"\s*\/?>/,
    `<meta property="og:url" content="${attr(url)}" />`,
    "og:url",
    route.file,
  );
  html = replaceOnce(
    html,
    /<meta property="og:title" content="[^"]*"\s*\/?>/,
    `<meta property="og:title" content="${attr(route.title)}" />`,
    "og:title",
    route.file,
  );
  html = replaceOnce(
    html,
    /<meta property="og:description" content="[^"]*"\s*\/?>/,
    `<meta property="og:description" content="${attr(route.description)}" />`,
    "og:description",
    route.file,
  );
  html = replaceOnce(
    html,
    /<script type="application\/ld\+json">[\s\S]*?<\/script>/,
    `<script type="application/ld+json">${structuredDataScript(route)}</script>`,
    "structured data",
    route.file,
  );

  // Right after the main script, so the browser asks for all of them together.
  if (preloadTags) {
    const mainScript = html.match(MAIN_SCRIPT)?.[0] ?? "";
    html = replaceOnce(
      html,
      MAIN_SCRIPT,
      `${mainScript}\n    ${preloadTags}`,
      "main script",
      route.file,
    );
  }

  return html;
}

function buildSitemap(): string {
  const entries = SITE_ROUTES.map((route) =>
    [
      "  <url>",
      `    <loc>${xml(canonicalUrl(route.path))}</loc>`,
      `    <lastmod>${route.lastmod}</lastmod>`,
      `    <changefreq>${route.changefreq}</changefreq>`,
      `    <priority>${route.priority}</priority>`,
      "  </url>",
    ].join("\n"),
  ).join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!-- Generated by scripts/prerender-seo.ts from shared/seo-routes.ts. Do not edit by hand. -->',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    entries,
    "</urlset>",
    "",
  ].join("\n");
}

/**
 * Belt-and-braces for the route list.
 *
 * App.tsx generates its <Switch> from SITE_ROUTES and the page map in routes.tsx is
 * typed by `RoutePath`, so the normal way of adding a route cannot drift. This catches the
 * abnormal way: someone hand-writing a literal <Route path="/newsletter"> that has no
 * table entry, and therefore no prerendered file — which would work under `vite dev`
 * (it has its own SPA fallback) and hard-404 in production.
 */
function assertNoUntabledRoutes(): void {
  const appPath = path.join(repoRoot, "client", "src", "App.tsx");
  const app = readFileSync(appPath, "utf8");
  const known = new Set<string>([
    ...SITE_ROUTES.map((r) => r.path),
    "/404", // deliberately not in the table: never prerendered, indexed or in the sitemap
  ]);

  const orphans = [...app.matchAll(/<Route[^>]*\spath="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((p) => !known.has(p));

  if (orphans.length > 0) {
    throw new Error(
      `[prerender-seo] client/src/App.tsx declares ${orphans.map((p) => `"${p}"`).join(", ")} ` +
        `with no entry in SITE_ROUTES. Those paths get no prerendered HTML file and would ` +
        `return a hard 404 in production. Add them to shared/seo-routes.ts.`,
    );
  }
}

async function main(): Promise<void> {
  assertNoUntabledRoutes();

  const shell = readFileSync(shellPath, "utf8");
  const render = await loadRenderer();
  const preloadTags = buildPreloadTags(shell);

  const root = SITE_ROUTES.find((r) => r.path === "/");
  if (!root || root.file !== "index.html") {
    throw new Error(
      '[prerender-seo] SITE_ROUTES must contain a "/" route whose file is "index.html".',
    );
  }

  const seen = new Set<string>();
  for (const route of SITE_ROUTES) {
    if (seen.has(route.file)) {
      throw new Error(`[prerender-seo] Duplicate output file "${route.file}".`);
    }
    seen.add(route.file);

    const target = path.join(outDir, route.file);
    if (path.relative(outDir, target).startsWith("..")) {
      throw new Error(`[prerender-seo] Refusing to write outside dist/public: ${route.file}`);
    }

    const { markup, words } = await renderMarkup(render, route);
    writeFileSync(
      target,
      renderRoute(shell, route, markup, preloadTags.get(route.path) ?? ""),
      "utf8",
    );
    console.log(
      `[prerender-seo] ${route.path.padEnd(26)} -> dist/public/${route.file.padEnd(30)} ${String(words).padStart(5)} words`,
    );
  }

  writeFileSync(path.join(outDir, "sitemap.xml"), buildSitemap(), "utf8");
  console.log(
    `[prerender-seo] sitemap.xml         -> ${SITE_ROUTES.length} URLs`,
  );
}

try {
  await main();
} finally {
  // The file list must not be published with the site, or be left in dist/public by
  // a run that failed part of the way through.
  rmSync(manifestDir, { recursive: true, force: true });
}
