import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

// Puts the "@ghost-callers/source" export condition ahead of Vite's defaults, so
// tests import workspace packages from their TypeScript source with no build.
// Vitest resolves test files through the SSR runner, so ssr.resolve.conditions
// is the entry that takes effect; resolve.conditions stays as well.
// No test.include is set, so default discovery (**/*.{test,spec}.?(c|m)[jt]s?(x))
// stays in place.
export default defineConfig({
  resolve: { conditions: ["@ghost-callers/source", ...defaultClientConditions] },
  ssr: { resolve: { conditions: ["@ghost-callers/source", ...defaultServerConditions] } },
});
