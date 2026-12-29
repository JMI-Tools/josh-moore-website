import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig } from "vite";

// The Manus runtime and jsx-loc plugins were scaffold-time debugging aids. They
// added ~370KB of inline script to every page and nothing on the site uses them.
const plugins = [react(), tailwindcss()];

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
