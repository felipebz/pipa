/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import wails from "@wailsio/runtime/plugins/vite";
import { playwright } from "@vitest/browser-playwright";
import { CONNECT_SRC } from "./src/lib/csp.ts";

/**
 * The browser the layout tests (*.browser.test.ts) run in: they need real heights. The app
 * runs in WebKitGTK on Linux and WebView2 (Chromium) on Windows; set "webkit" here to check
 * WebKit's layout instead (CI then needs `playwright install --with-deps webkit`).
 */
const LAYOUT_BROWSER = "chromium";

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
      const connect = ctx.server ? `${CONNECT_SRC} ws://127.0.0.1:${port} ws://localhost:${port}` : CONNECT_SRC;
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
    // The README screenshot's reference is docs/screenshot.png, outside the frontend.
    ...(process.env.PIPA_SCREENSHOT ? { fs: { allow: [".", "../docs"] } } : {}),
  },
  // The CSP stays out of the test runner's own page.
  plugins: [...(process.env.VITEST ? [] : [csp()]), svelte(), wails("./bindings")],
  // Tests mount components as the page does, with Svelte's browser build.
  resolve: process.env.VITEST ? { conditions: ["browser"] } : undefined,
  test: {
    // Only with --coverage. SonarQube reads lcov, and does not analyze .svelte files.
    coverage: {
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.d.ts", "src/**/*.test.ts", "src/test-*.ts", "src/readme.screenshot.ts", "src/**/__fixtures__/**"],
      reporter: ["text-summary", "lcovonly"],
    },
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.ts", "scripts/**/*.test.mjs"],
          exclude: ["src/**/*.browser.test.ts"],
          setupFiles: ["./src/test-setup.ts"],
          // style.css as text: style.test.ts checks the contrast of its colours.
          css: { include: [/\/src\/style\.css/] },
        },
      },
      {
        // Only what needs real heights; everything else stays in happy-dom.
        extends: true,
        test: {
          name: "layout",
          include: ["src/**/*.browser.test.ts"],
          setupFiles: ["./src/test-setup.browser.ts"],
          browser: { enabled: true, headless: true, provider: playwright(), instances: [{ browser: LAYOUT_BROWSER }] },
        },
      },
      // The README's screenshot (src/readme.screenshot.ts), only with `npm run screenshot`: its
      // picture depends on the fonts of the machine that takes it, and CI's is the reference.
      ...(process.env.PIPA_SCREENSHOT
        ? [
            {
              extends: true,
              test: {
                name: "screenshot",
                include: ["src/**/*.screenshot.ts"],
                browser: {
                  enabled: true,
                  headless: true,
                  // Twice the pixels, sharp on high-density screens; no animations, so the picture is stable.
                  provider: playwright({ contextOptions: { deviceScaleFactor: 2, reducedMotion: "reduce" } }),
                  instances: [{ browser: "chromium" as const }],
                  expect: {
                    toMatchScreenshot: {
                      resolveScreenshotPath: ({ root }: { root: string }) => `${root}/../docs/screenshot.png`,
                    },
                  },
                },
              },
            },
          ]
        : []),
    ],
  },
});
