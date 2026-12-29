import { describe, expect, it } from "vitest";

import {
  CARD_DIMENSIONS,
  cardSizeLabel,
  cardSizeName,
  DEFAULT_SETTINGS,
  SettingsSchema,
} from "@/context/SettingsContext";
import { migrateStandardCardSizeV14 } from "@/store/settingsStore";

import { needsBleed } from "./add-bleed";
import { lengthToMm } from "./length-units";
import { coveringWidthMm, PRINT_MARGIN_MM } from "./print-margin";

const M = PRINT_MARGIN_MM * 2;

describe("coveringWidthMm", () => {
  it.each([
    [63, 88],
    [70, 120],
    [88, 63],
    [70, 70],
  ])("draws a %sx%s card with its margin at its real size", (w, h) => {
    expect(coveringWidthMm(w, h, (w + M) / (h + M))).toBeCloseTo(w + M, 6);
  });

  it("leaves no gap above and below an image that's too wide", () => {
    const aspect = 1040 / 745;
    expect(coveringWidthMm(63, 88, aspect) / aspect).toBeCloseTo(88 + M, 6);
  });

  it("fills the width with an image that's too tall", () => {
    expect(coveringWidthMm(63, 88, 0.5)).toBeCloseTo(63 + M, 6);
  });
});

// 2.48 x 3.46 in is the card; 0.12 in more on every edge makes 2.72 x 3.7 in,
// which is 3264 x 4440 px at 1200 DPI.
describe("a 3264 x 4440 Magic card", () => {
  const { width: w, height: h } = CARD_DIMENSIONS.standard;
  const card = { w, h };

  it("is a Standard card", () => {
    expect(w / 25.4).toBeCloseTo(2.48, 9);
    expect(h / 25.4).toBeCloseTo(3.46, 9);
    expect(cardSizeLabel("standard")).toBe("63 × 88 mm");
  });

  it("has the margin and prints at exactly 1200 DPI", () => {
    expect(needsBleed(3264, 4440, card.w, card.h)).toBe(false);
    const widthIn = coveringWidthMm(card.w, card.h, 3264 / 4440) / 25.4;
    expect(widthIn).toBeCloseTo(2.72, 6);
    expect(3264 / widthIn).toBeCloseTo(1200, 3);
    expect((widthIn * 4440) / 3264).toBeCloseTo(3.7, 6);
  });
});

describe("settings saved with a Standard card at 63 x 88", () => {
  const old = { ...DEFAULT_SETTINGS, cardWidth: "63", cardHeight: "88" };

  it("get the size Standard has now", () => {
    expect(SettingsSchema.parse(old)).toEqual(DEFAULT_SETTINGS);
    const preset = { basePdfId: null, defaultCardBack: null };
    const migrated = migrateStandardCardSizeV14({
      settings: old,
      presets: {
        standard: { ...preset, settings: old },
        tarot: {
          ...preset,
          settings: { ...old, cardWidth: "70", cardHeight: "120" },
        },
      },
    });
    expect(migrated.settings).toEqual(DEFAULT_SETTINGS);
    expect(migrated.presets.standard.settings).toEqual(DEFAULT_SETTINGS);
    expect(migrated.presets.tarot.settings.cardWidth).toBe("70");
  });

  it("keep the longest guides they could have", () => {
    const longest = { ...old, guideLength: "31.5" };
    expect(SettingsSchema.parse(longest).guideLength).toBe("31.496");
    expect(
      SettingsSchema.safeParse({ ...old, guideLength: "40" }).success,
    ).toBe(false);
  });

  it("are still named Standard, and other sizes aren't", () => {
    expect(cardSizeName(63, 88)).toBe("standard");
    expect(cardSizeName(62.992, 87.884)).toBe("standard");
    expect(cardSizeName(63, 89)).toBeNull();
  });
});

it("lets the whole 0.12 in margin be printed as bleed", () => {
  const withBleed = (inches: string) =>
    SettingsSchema.safeParse({
      ...DEFAULT_SETTINGS,
      guidesThickness: "0",
      bleedEdge: lengthToMm(inches, "in"),
    }).success;

  expect(withBleed("0.12")).toBe(true);
  expect(withBleed("0.1201")).toBe(false);
});
