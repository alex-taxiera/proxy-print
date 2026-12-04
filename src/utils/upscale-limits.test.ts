import { describe, expect, it } from "vitest";

import { shouldUpscale } from "./upscale-limits";

describe("shouldUpscale", () => {
  it("upscales a Scryfall-sized card", () => {
    expect(shouldUpscale(745, 1040)).toBe(true);
  });

  it("skips an image that is already print resolution", () => {
    // An MPC card at 1500 DPI
    expect(shouldUpscale(3720, 5196)).toBe(false);
  });

  it("skips an image with no size", () => {
    expect(shouldUpscale(0, 1040)).toBe(false);
  });
});
