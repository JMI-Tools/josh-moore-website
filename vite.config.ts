import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig, type Rollup } from "vite";

// The Manus runtime and jsx-loc plugins were scaffold-time debugging aids. They
// added ~370KB of inline script to every page and nothing on the site uses them.
const plugins = [react(), tailwindcss()];

/**
 * Each page is its own script (client/src/routes.tsx). Left alone, the bundler also
 * makes a separate tiny file for every icon and layout piece that two pages share,
 * so one page would ask for a dozen files. Two named groups keep that to two or
 * three files a page:
 *   - "index", the core: everything the first script needs before any page loads,
 *     plus what every page draws with (the header, footer, layout pieces, shared
 *     icons and the animation library). Every page needs all of it, and one file
 *     downloads faster next to the stylesheet than two.
 *   - "tools": what the calculators share.
 * and then one file per page.
 *
 * A group takes along everything its files import unless that already belongs to
 * another group, which is why the core is listed file by file below: otherwise the
 * bundler would split the first script in two. A layout piece only one page uses is
 * left with that page, so no page downloads what only another one needs.
 */
const SHARED_BY_PAGES =
  /\/node_modules\/(lucide-react|framer-motion|motion-dom|motion-utils)\/|\/client\/src\/components\/(site\/|Header\.tsx$|Footer\.tsx$)/;
const SHARED_BY_TOOLS = /\/client\/src\/components\/tools\/|\/shared\/calculators\.ts$/;

type ChunkMeta = { getModuleInfo: Rollup.GetModuleInfo; getModuleIds: () => IterableIterator<string> };

/** Every file the first script reaches without waiting for a page, worked out once a build. */
const coreFilesByBuild = new WeakMap<Rollup.GetModuleInfo, Set<string>>();
function coreFiles({ getModuleInfo, getModuleIds }: ChunkMeta): Set<string> {
  let core = coreFilesByBuild.get(getModuleInfo);
  if (!core) {
    core = new Set<string>();
    const queue = Array.from(getModuleIds()).filter((id) => getModuleInfo(id)?.isEntry);
    while (queue.length > 0) {
      const id = queue.pop()!;
      if (core.has(id)) continue;
      core.add(id);
      queue.push(...(getModuleInfo(id)?.importedIds ?? []));
    }
    coreFilesByBuild.set(getModuleInfo, core);
  }
  return core;
}

/** How many pages need this file, counted by walking up through whatever imports it. */
function pagesUsing(id: string, getModuleInfo: Rollup.GetModuleInfo): number {
  const pages = new Set<string>();
  const seen = new Set([id]);
  const queue = [id];
  while (queue.length > 0) {
    const info = getModuleInfo(queue.pop()!);
    if (!info) continue;
    if (info.dynamicImporters.length > 0) pages.add(info.id);
    for (const importer of info.importers) {
      if (!seen.has(importer)) {
        seen.add(importer);
        queue.push(importer);
      }
    }
  }
  return pages.size;
}

function chunkGroup(id: string, meta: ChunkMeta): string | undefined {
  if (coreFiles(meta).has(id)) return "index";
  const file = id.replace(/\\/g, "/").replace(/\?.*$/, "");
  const group = SHARED_BY_PAGES.test(file) ? "index" : SHARED_BY_TOOLS.test(file) ? "tools" : undefined;
  return group && pagesUsing(id, meta.getModuleInfo) > 1 ? group : undefined;
}

// `vite build` makes the site in dist/public. `vite build --ssr src/entry-server.tsx`
// makes the build-time page renderer in dist/server, which scripts/prerender-seo.ts
// loads and which is never deployed (Vercel only publishes dist/public).
export default defineConfig(({ isSsrBuild }) => ({
  plugins,
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  envDir: path.resolve(import.meta.dirname),
  root: path.resolve(import.meta.dirname, "client"),
  publicDir: path.resolve(import.meta.dirname, "client", "public"),
  build: {
    outDir: path.resolve(import.meta.dirname, isSsrBuild ? "dist/server" : "dist/public"),
    emptyOutDir: true,
    // The renderer bundle needs none of client/public (logos, PDFs, video frames).
    copyPublicDir: !isSsrBuild,
    // Each page is its own script (client/src/routes.tsx), but the styles stay in
    // one file that every HTML page links, so the page text baked into the HTML is
    // never on screen without its styles while a page's script is still on its way.
    cssCodeSplit: false,
    // Lists which script files each page needs. scripts/prerender-seo.ts reads it
    // to add the matching preload links to each page, then deletes it, so it is
    // never published.
    manifest: !isSsrBuild,
    rollupOptions: isSsrBuild
      ? undefined
      : { output: { manualChunks: chunkGroup } },
  },
  server: {
    host: true,
    allowedHosts: ["localhost", "127.0.0.1"],
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
}));
