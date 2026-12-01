/**
 * Best-effort detection of the visitor's desktop system, to pick the desktop
 * app download to recommend. Takes a navigator-like object so it stays
 * testable in Node.
 *
 * `get-os.ts` answers a different question (which modifier key to show) and
 * stays separate.
 */

export type DesktopOs = "windows" | "macos" | "linux";

/** The parts of `Navigator` read here. `userAgentData` is Chromium's, and not in the DOM types. */
export type NavigatorLike = {
  userAgent: string;
  maxTouchPoints?: number;
  userAgentData?: { platform: string };
};

export function detectDesktopOs(nav: NavigatorLike): DesktopOs | null {
  const platform = nav.userAgentData?.platform;
  if (platform) {
    if (platform === "Windows") return "windows";
    if (platform === "macOS") return "macos";
    if (platform === "Linux") return "linux";
    return null;
  }

  const ua = nav.userAgent;
  if (/Windows NT/.test(ua)) return "windows";
  // iPadOS in desktop mode sends a Mac user agent; touch support gives it away.
  if (/Macintosh/.test(ua)) {
    return (nav.maxTouchPoints ?? 0) <= 1 ? "macos" : null;
  }
  if (/Android|CrOS/.test(ua)) return null;
  if (/Linux|X11/.test(ua)) return "linux";
  return null;
}
