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
 * Whether the site has been deployed again since this page loaded.
 *
 * A deploy removes the previous build's files, and the site answers a missing
 * file with index.html, so a page left open across a deploy can no longer load
 * its own workers or lazy chunks. The new index.html points at a different
 * entry script; that tells the two apart. Any doubt (offline, no entry found)
 * answers false, so callers fall back to their usual error.
 */
export const isAppOutdated = async (
  entry: string | undefined = loadedEntry(),
  fetchPage: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<boolean> => {
  if (!entry) return false;
  try {
    const response = await fetchPage("/", { cache: "no-store" });
    if (!response.ok) return false;
    const html = await response.text();
    return !html.includes(`src="${entry}"`);
  } catch {
    return false;
  }
};

/** Shown when a page left open across a deploy can no longer do its work. */
export const APP_OUTDATED_MESSAGE =
  "Print My Proxy has been updated since this page was opened. Reload the page to continue; your cards and settings are kept.";
