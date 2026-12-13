import { describe, expect, it } from "vitest";

import { formatSize } from "./format-size";

describe("formatSize", () => {
  it("picks a readable unit", () => {
    expect(formatSize(512)).toBe("512 B");
    expect(formatSize(2048)).toBe("2 KB");
    expect(formatSize(12.34 * 1024 ** 2)).toBe("12.3 MB");
    expect(formatSize(4.83 * 1024 ** 3)).toBe("4.8 GB");
  });
});
