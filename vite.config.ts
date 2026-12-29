/// <reference types="vitest/config" />
// https://vite.dev/config/
import { cloudflare } from "@cloudflare/vite-plugin";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import react from "@vitejs/plugin-react";
import { playwright } from "@vitest/browser-playwright";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "path";
import { defineConfig } from "vite";

import { sentryReleaseName } from "./src/utils/sentry-release";

const dirname =
  typeof __dirname !== "undefined"
    ? __dirname
    : path.dirname(fileURLToPath(import.meta.url));

// Set by the Tauri CLI for the commands it runs (`tauri dev`, `tauri build`).
// The desktop app loads the same bundle from disk, so it has no use for the
// Cloudflare Worker and builds to its own directory.
const isDesktop = Boolean(process.env.TAURI_ENV_PLATFORM);

// The release workflow bumps package.json, tags that commit, and the tag
// builds production and the desktop release.
const isReleaseTag = process.env.GITHUB_REF_TYPE === "tag";
const sentryRelease = sentryReleaseName({
  version: (
    JSON.parse(readFileSync(path.join(dirname, "package.json"), "utf8")) as {
      version: string;
    }
  ).version,
  sha: process.env.GITHUB_SHA ?? gitHead(),
  isReleaseTag,
});

function gitHead(): string | undefined {
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  } catch {
    return undefined;
  }
}

// More info at: https://storybook.js.org/docs/next/writing-tests/integrations/vitest-addon
export default defineConfig({
  plugins: [
    react(),
    // Injects the release name into the bundle. With SENTRY_AUTH_TOKEN set
    // (CI deploys) it also uploads source maps, and a tagged build creates
    // the release with its commits, so a "Fixes <issue>" commit resolves the
    // issue in the version that shipped it.
    sentryVitePlugin({
      org: "proxyprint",
      project: "javascript-react",
      release: {
        name: sentryRelease,
        // Other builds' events still create their release when they arrive.
        create: isReleaseTag,
        setCommits: isReleaseTag ? { auto: true, ignoreMissing: true } : false,
      },
      // A Sentry outage or an expired token mustn't stop a deploy.
      errorHandler: (err) => {
        console.warn("[sentry] release or source map upload failed:", err);
      },
    }),
    ...(isDesktop ? [] : [cloudflare()]),
  ],
  envPrefix: ["VITE_", "TAURI_ENV_"],
  // Keeps Rust compiler output visible when the Tauri CLI runs the dev server.
  clearScreen: !isDesktop,
  worker: {
    format: "es",
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    // tauri.conf.json points at this port, so don't silently pick another.
    strictPort: isDesktop,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
    proxy: {
      "/cdn-images": {
        target: "https://cdn.mpcautofill.com/images/google_drive/full",
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/cdn-images/, ""),
      },
    },
  },
  build: {
    outDir: isDesktop ? "dist-desktop" : "dist",
    rollupOptions: {
      output: {
        manualChunks: (moduleId) =>
          ["chakra-ui", "pdf-lib", "sentry"].find((lib) =>
            moduleId.includes(lib),
          ),
      },
    },

    sourcemap: true,
  },
  test: {
    projects: [
      {
        extends: true,
        plugins: [
          // The plugin will run tests for the stories defined in your Storybook config
          // See options at: https://storybook.js.org/docs/next/writing-tests/integrations/vitest-addon#storybooktest
          storybookTest({
            configDir: path.join(dirname, ".storybook"),
            storybookScript: "npm run storybook --no-open",
          }),
        ],
        test: {
          name: "storybook",
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({}),
            instances: [
              {
                browser: "chromium",
              },
            ],
          },
          setupFiles: [".storybook/vitest.setup.ts"],
        },
      },
    ],
  },
});
