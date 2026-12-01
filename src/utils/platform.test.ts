import { describe, expect, it } from "vitest";

import { detectDesktopOs } from "./platform";

const UA = {
  windows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
  linux:
    "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  chromebook:
    "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
};

describe("detectDesktopOs", () => {
  it("reads client hints first", () => {
    expect(
      detectDesktopOs({
        userAgent: UA.mac,
        userAgentData: { platform: "Windows" },
      }),
    ).toBe("windows");
    expect(
      detectDesktopOs({ userAgent: "", userAgentData: { platform: "macOS" } }),
    ).toBe("macos");
    expect(
      detectDesktopOs({ userAgent: "", userAgentData: { platform: "Linux" } }),
    ).toBe("linux");
    expect(
      detectDesktopOs({
        userAgent: "",
        userAgentData: { platform: "Android" },
      }),
    ).toBeNull();
  });

  it("falls back to the user agent", () => {
    expect(detectDesktopOs({ userAgent: UA.windows })).toBe("windows");
    expect(detectDesktopOs({ userAgent: UA.mac })).toBe("macos");
    expect(detectDesktopOs({ userAgent: UA.linux })).toBe("linux");
  });

  it("doesn't take phones, tablets and Chromebooks for desktops", () => {
    expect(detectDesktopOs({ userAgent: UA.android })).toBeNull();
    expect(detectDesktopOs({ userAgent: UA.iphone })).toBeNull();
    expect(detectDesktopOs({ userAgent: UA.chromebook })).toBeNull();
    // iPadOS asks for desktop sites with a Mac user agent.
    expect(
      detectDesktopOs({ userAgent: UA.mac, maxTouchPoints: 5 }),
    ).toBeNull();
  });
});
