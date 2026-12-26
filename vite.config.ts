import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [
    react(),
    // Plugin to inject environment variables into HTML
    {
      name: 'html-transform',
      transformIndexHtml(html: string) {
        // Read the GA4 id from the build environment — never hardcode it, or every
        // build (incl. dev/staging) would ship prod analytics. Empty → the inline
        // loader's `startsWith('G-')` guard skips gtag entirely (analytics off). (F-M08)
        return html.replace(
          '%VITE_GA4_MEASUREMENT_ID%',
          process.env.VITE_GA4_MEASUREMENT_ID ?? ''
        );
      },
    },
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
    },
  },
  root: path.resolve(import.meta.dirname, "client"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
    // Never inline a font as a data: address: the CSP allows fonts from 'self' only.
    assetsInlineLimit: (file) => (file.endsWith(".woff2") ? false : undefined),
  },
  server: {
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
});