import { IS_DESKTOP } from "@/desktop/window";

/**
 * The entry script this page was loaded with, e.g. `/assets/index-abc.js`.
 * Nothing in a dev server or the desktop app, which can't fall behind a
 * deploy.
 */
const loadedEntry = () =>
  import.meta.env.DEV || IS_DESKTOP || typeof document === "undefined"
    ? undefined
    : (document
        .querySelector<HTMLScriptElement>('script[type="module"][src]')
        ?.getAttribute("src") ?? undefined);

/**
 * What the site says about the build this page is running.
 *
 * - `outdated`: the site has been deployed again since this page loaded. A
 *   deploy removes the previous build's files, and the site answers a missing
 *   file with index.html, so a page left open across a deploy can no longer
 *   load its own workers or lazy chunks. The new index.html points at a
 *   different entry script; that tells the two apart.
 * - `current`: the site still serves this page's entry script.
 * - `unreachable`: the request for the site never got an answer, so the
 *   device is offline or its connection dropped.
 * - `unknown`: no answer either way (a dev server, the desktop app, an error
 *   status, or no entry script found).
 */
export type AppVersionStatus =
  | "outdated"
  | "current"
  | "unreachable"
  | "unknown";

export const checkAppVersion = async (
  entry: string | undefined = loadedEntry(),
  fetchPage: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<AppVersionStatus> => {
  if (!entry) return "unknown";
  let response: Response;
  try {
    response = await fetchPage("/", { cache: "no-store" });
  } catch {
    // fetch only rejects when no response came back at all.
    return "unreachable";
  }
  if (!response.ok) return "unknown";
  try {
    const html = await response.text();
    return html.includes(`src="${entry}"`) ? "current" : "outdated";
  } catch {
    // The connection dropped while the page was coming in.
    return "unreachable";
  }
};

/** Shown when a page left open across a deploy can no longer do its work. */
export const APP_OUTDATED_MESSAGE =
  "Print My Proxy has been updated since this page was opened. Reload the page to continue; your cards and settings are kept.";
