import { describe, it, expect } from "vitest";

import { addBleedEdge, needsBleed } from "./add-bleed";
import { PRINT_MARGIN_MM } from "./print-margin";

describe("needsBleed", () => {
  describe("Scryfall image case", () => {
    it("should return true for Scryfall image (745x1040) targeting standard card size (63x88mm)", () => {
      const result = needsBleed(745, 1040, 63, 88);
      expect(result).toBe(true);
    });
  });
});

const px = (mm: number, dpi: number) => Math.round((mm / 25.4) * dpi);

/** An image of a card at a DPI, with or without the print margin. */
const cardImage = (w: number, h: number, dpi: number, margin: boolean) => {
  const extra = margin ? PRINT_MARGIN_MM * 2 : 0;
  return [px(w + extra, dpi), px(h + extra, dpi)] as const;
};

describe("needsBleed for any card size", () => {
  it("looks for 0.12in on every edge", () => {
    expect(PRINT_MARGIN_MM / 25.4).toBeCloseTo(0.12, 10);
  });

  it.each([
    ["standard", 63, 88],
    ["poker", 63.5, 88.9],
    ["japanese", 59, 86],
    ["mini", 44, 68],
    ["tarot", 70, 120],
    ["oversized", 88.9, 127],
    ["landscape", 88, 63],
    ["square", 70, 70],
    ["nearly square", 70, 71],
  ])("tells a %s card with the margin from one without", (_, w, h) => {
    for (const dpi of [150, 300, 600, 800, 1200]) {
      expect(needsBleed(...cardImage(w, h, dpi, false), w, h)).toBe(true);
      expect(needsBleed(...cardImage(w, h, dpi, true), w, h)).toBe(false);
    }
  });

  it("is right for every whole-mm size, whichever way the pixels round", () => {
    const wrong: string[] = [];
    for (let w = 30; w <= 250; w += 1) {
      for (let h = 30; h <= 250; h += 1) {
        for (const dpi of [150, 300, 600, 1200]) {
          for (const nudge of [-1, 0, 1]) {
            for (const margin of [false, true]) {
              const [imgW, imgH] = cardImage(w, h, dpi, margin);
              if (needsBleed(imgW + nudge, imgH, w, h) === margin) {
                wrong.push(`${w}x${h} ${dpi}dpi ${margin} ${nudge}`);
              }
            }
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("adds bleed to a square image when nothing shows it has a margin", () => {
    expect(needsBleed(1013, 1013, 70, 70)).toBe(true);
  });

  it("finds no margin on a bare standard card used at another size", () => {
    expect(needsBleed(745, 1040, 59, 86)).toBe(true);
    expect(needsBleed(745, 1040, 70, 120)).toBe(true);
    expect(needsBleed(1040, 745, 86, 59)).toBe(true);
  });

  it("finds the margin on a standard card used at another size", () => {
    for (const [w, h] of [
      [59, 86],
      [70, 120],
      [44, 68],
    ]) {
      expect(needsBleed(3264, 4440, w, h)).toBe(false);
      expect(needsBleed(822, 1122, w, h)).toBe(false);
      expect(needsBleed(4440, 3264, h, w)).toBe(false);
    }
  });

  it("still finds the margin when the size with it is shaped like a standard card", () => {
    expect(needsBleed(...cardImage(57, 82, 300, true), 57, 82)).toBe(false);
  });

  it("accepts a poker-sized image and margins a little off on a standard card", () => {
    // MPC's 822 x 1122 (2.5 x 3.5in with 0.12in at 300 DPI), 3mm, and 5mm.
    expect(needsBleed(822, 1122, 63, 88)).toBe(false);
    expect(needsBleed(px(69, 600), px(94, 600), 63, 88)).toBe(false);
    expect(needsBleed(px(73, 600), px(98, 600), 63, 88)).toBe(false);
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
