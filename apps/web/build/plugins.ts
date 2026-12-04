import type { Plugin } from "vite";

/** Specifiers the Runtime_Source may import at runtime (besides relative paths inside `src`). */
export const RUNTIME_ALLOWED: readonly string[] = [
  "react",
  "react-dom/client",
  "@ghost-callers/haunted-bank/engine",
  "@ghost-callers/report",
  "@ghost-callers/evidence",
  "@ghost-callers/protocol",
  "@fontsource/vt323/400.css",
  "@fontsource/space-grotesk/500.css",
  "@fontsource/space-grotesk/700.css",
  "@fontsource/jetbrains-mono/400.css",
  "@fontsource/jetbrains-mono/600.css",
  "@fontsource/jetbrains-mono/700.css",
];

/** Specifiers `import type` may name: the runtime set plus the packages that carry only types here. */
export const TYPE_ONLY_ALLOWED: readonly string[] = [
  ...RUNTIME_ALLOWED,
  "@ghost-callers/callers",
  "@ghost-callers/guard",
  "@ghost-callers/phone",
];

const NODE_BUILTINS = new Set([
  "assert", "buffer", "child_process", "cluster", "crypto", "dgram", "dns", "events", "fs", "fs/promises",
  "http", "http2", "https", "module", "net", "os", "path", "perf_hooks", "process", "readline", "stream",
  "tls", "url", "util", "v8", "vm", "worker_threads", "zlib",
]);

/** A reason when the specifier must never enter the browser bundle, else null. */
export function forbiddenSpecifier(s: string): string | null {
  if (s.startsWith("node:") || NODE_BUILTINS.has(s)) return "Node built-in module";
  if (s === "hono" || s.startsWith("hono/") || s.startsWith("@hono/")) return "Hono server code";
  if (s === "@ghost-callers/haunted-bank") return "haunted-bank root (use /engine)";
  if (s.startsWith("@ghost-callers/haunted-bank/") && s !== "@ghost-callers/haunted-bank/engine") {
    return "haunted-bank outside /engine";
  }
  if (s === "@ghost-callers/callers/personas" || s === "@ghost-callers/callers/openai") {
    return "callers file or LLM code";
  }
  if (s === "@ghost-callers/phone/gateway") return "network gateway";
  return null;
}

/** enforce "pre"; resolveId fails the build for any forbidden specifier from any importer. */
export function browserBoundary(): Plugin {
  return {
    name: "ghost-callers:browser-boundary",
    enforce: "pre",
    resolveId(source, importer) {
      const reason = forbiddenSpecifier(source);
      if (reason !== null) {
        this.error(
          `Browser boundary: "${source}" (${reason}) is imported by ${importer ?? "(entry)"}. ` +
            `Use @ghost-callers/haunted-bank/engine or an import type instead.`,
        );
      }
      return null;
    },
  };
}

export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";

/** apply "build"; transformIndexHtml adds the CSP meta tag as the first child of <head>. */
export function contentSecurityPolicy(): Plugin {
  return {
    name: "ghost-callers:content-security-policy",
    apply: "build",
    transformIndexHtml() {
      return [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: CSP },
          injectTo: "head-prepend",
        },
      ];
    },
  };
}
