import { describe, it, expect } from "vitest";

import { addBleedEdge, needsBleed } from "./add-bleed";

describe("needsBleed", () => {
  describe("Scryfall image case", () => {
    it("should return true for Scryfall image (745x1040) targeting standard card size (63x88mm)", () => {
      const result = needsBleed(745, 1040, 63, 88);
      expect(result).toBe(true);
    });
  });
});

describe("card sizes from an emptied form field", () => {
  it("never needs bleed for a zero or non-numeric card size", () => {
    expect(needsBleed(745, 1040, 0, 88)).toBe(false);
    expect(needsBleed(745, 1040, 63, Number.NaN)).toBe(false);
  });

  it("returns the image untouched instead of drawing at an infinite DPI", async () => {
    const src = new Blob(["not decoded"], { type: "image/png" });
    await expect(addBleedEdge(src, "image/png", 0, 88)).resolves.toBe(src);
    await expect(
      addBleedEdge(src, "image/png", 63, Number.POSITIVE_INFINITY),
    ).resolves.toBe(src);
  });
});
