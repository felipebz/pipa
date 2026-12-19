/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import wails from "@wailsio/runtime/plugins/vite";

const port = Number(process.env.WAILS_VITE_PORT) || 9245;

/**
 * The page's Content Security Policy. Everything comes from the app itself: a reply
 * (or a prompt injection in what the model read) cannot make the page fetch, load or
 * run anything from elsewhere. Inline styles stay allowed: Svelte, Mermaid's SVGs and
 * sized images set them. In development, Vite's hot reload also talks to its own server.
 */
function csp(): Plugin {
  return {
    name: "pipa-csp",
    transformIndexHtml(html, ctx) {
      const connect = ctx.server ? `'self' ws://127.0.0.1:${port} ws://localhost:${port}` : "'self'";
      const policy = [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        `connect-src ${connect}`,
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
      ].join("; ");
      return { html, tags: [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: policy }, injectTo: "head-prepend" }] };
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
  },
  plugins: [csp(), svelte(), wails("./bindings")],
  // Tests mount components as the page does, with Svelte's browser build.
  resolve: process.env.VITEST ? { conditions: ["browser"] } : undefined,
  // style.css as text: style.test.ts checks the contrast of its colours.
  test: { setupFiles: ["./src/test-setup.ts"], css: { include: [/\/src\/style\.css/] } },
});
