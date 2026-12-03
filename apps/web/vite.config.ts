import react from "@vitejs/plugin-react";
import { defaultClientConditions, defaultServerConditions, defineConfig } from "vite";
import { browserBoundary, contentSecurityPolicy } from "./build/plugins.js";

export default defineConfig({
  base: "./",
  plugins: [browserBoundary(), contentSecurityPolicy(), react()],
  resolve: { conditions: ["@ghost-callers/source", ...defaultClientConditions] },
  ssr: { resolve: { conditions: ["@ghost-callers/source", ...defaultServerConditions] } },
  // 0: never inline an asset as a data: URL, so fonts and OFL.txt ship as hashed files under font-src/default-src 'self'.
  build: { target: "es2023", sourcemap: true, assetsInlineLimit: 0 },
});
