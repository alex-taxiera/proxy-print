import { describe, expect, it } from "vitest";

import { sentryReleaseName } from "./sentry-release";

describe("sentryReleaseName", () => {
  it("names a tagged build by its version", () => {
    expect(
      sentryReleaseName({
        version: "2.4.3",
        sha: "e172d05e346f1873ff431110c61b281b4c1c92e2",
        isReleaseTag: true,
      }),
    ).toBe("proxy-print@2.4.3");
  });

  it("names other builds as a pre-release of the next patch", () => {
    expect(
      sentryReleaseName({
        version: "2.4.2",
        sha: "e172d05e346f1873ff431110c61b281b4c1c92e2",
        isReleaseTag: false,
      }),
    ).toBe("proxy-print@2.4.3-dev+e172d05");
  });

  it("leaves out the build when the commit is unknown", () => {
    expect(sentryReleaseName({ version: "2.4.2", isReleaseTag: false })).toBe(
      "proxy-print@2.4.3-dev",
    );
  });
});
