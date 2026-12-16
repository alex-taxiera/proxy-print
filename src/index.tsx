import * as Sentry from "@sentry/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { installExternalLinkHandler } from "@/desktop/open-external";
import { windowFrame } from "@/desktop/window";
import { removeExportFiles } from "@/utils/pdf-output/file-targets";
import {
  isDndKitPointerCaptureError,
  isInjectedPageScriptError,
} from "@/utils/sentry-filters";
import { installTranslationDomGuard } from "@/utils/translation-dom-guard";

import App from "./App.tsx";

const SENTRY_ENV =
  typeof import.meta.env.VITE_SENTRY_ENV === "string"
    ? import.meta.env.VITE_SENTRY_ENV
    : import.meta.env.MODE;

const SENTRY_DSN =
  typeof import.meta.env.VITE_SENTRY_DSN === "string"
    ? import.meta.env.VITE_SENTRY_DSN
    : undefined;

Sentry.init({
  dsn: SENTRY_DSN,
  // Setting this option to true will send default PII data to Sentry.
  // For example, automatic IP address collection on events
  sendDefaultPii: true,
  // Logs
  enableLogs: true,
  integrations: [
    Sentry.browserTracingIntegration(),
    Sentry.replayIntegration({
      maskAllText: false,
      maskAllInputs: false,
      blockAllMedia: false,
      unmask: ["input", "textarea"],
    }),
    // send console.log, console.error, and console.warn calls as logs to Sentry
    Sentry.consoleLoggingIntegration({ levels: ["log", "error", "warn"] }),
  ],

  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: 1,

  tracesSampleRate: SENTRY_ENV === "production" ? 0.1 : 1,
  tracePropagationTargets: [
    // The dev server only. A bare "localhost" matches anywhere in a URL, which
    // takes in the desktop app's own schemes (ipc.localhost,
    // scryfall-img.localhost), and the trace headers then fail their CORS
    // preflight.
    /^https?:\/\/localhost[:/]/,
    /^https:\/\/printmyproxy\.com/,
    /^https:\/\/dev\.printmyproxy\.com/,
    /^https:\/\/proxyprint\.taxiera\.net/,
    /^https:\/\/dev-proxyprint\.taxiera\.net/,
    /^https:\/\/devprint\.taxiera\.net/,
  ],

  environment: SENTRY_ENV,

  // Errors from code the app doesn't own: browser extensions and the
  // in-app browsers of other apps. None of them can be fixed here.
  ignoreErrors: [
    // Crypto wallet extensions poking at window.ethereum
    "window.ethereum",
    // Extensions messaging a tab that has gone away
    "Invalid call to runtime.sendMessage(). Tab not found.",
    // Android WebView bridge torn down while the page still calls it
    "Java object is gone",
  ],
  denyUrls: [
    /^chrome-extension:\/\//,
    /^moz-extension:\/\//,
    /^safari-(web-)?extension:\/\//,
  ],
  beforeSend: (event) =>
    isDndKitPointerCaptureError(event) ||
    isInjectedPageScriptError(event, window.location.href)
      ? null
      : event,
});

console.debug(`Sentry environment: ${SENTRY_ENV}`);

const frame = windowFrame();
Sentry.setTag("runtime", frame === "browser" ? "web" : "desktop");
if (frame !== "browser") {
  // Sizes the title bar and keeps dialogs clear of it (see theme.ts).
  document.documentElement.dataset.windowFrame = frame;
  installExternalLinkHandler();
} else {
  // A web export streams into the site's own storage where it can't pick a
  // file; whatever the last one left there goes now.
  void removeExportFiles();
}

// Before React touches the DOM, so translated pages can't crash a render.
installTranslationDomGuard();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
