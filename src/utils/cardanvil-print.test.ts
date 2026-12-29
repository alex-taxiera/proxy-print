import { describe, expect, it } from "vitest";

import type { CardAnvilPrintItem } from "@/desktop/cardanvil-print";

import { needsBleed } from "./add-bleed";
import {
  cardAnvilPrintFileName,
  cardSizeChange,
  expandCardAnvilPrintSlots,
} from "./cardanvil-print";

const image = (mime: "image/png" | "image/jpeg" = "image/png") => ({
  file: "0-front.png",
  mime,
  widthPx: 3264,
  heightPx: 4440,
  bleedMm: { x: 3.044, y: 2.99 },
});

const item = (
  index: number,
  overrides: Partial<CardAnvilPrintItem> = {},
): CardAnvilPrintItem => ({
  index,
  front: image(),
  quantity: 1,
  ...overrides,
});

describe("expandCardAnvilPrintSlots", () => {
  it("fills one slot per copy, in order, with each card's own back", () => {
    const slots = expandCardAnvilPrintSlots(
      [item(0, { quantity: 3, back: image("image/jpeg") }), item(1)],
      (card, face) => `${card.index}-${face}`,
    );

    expect(slots).toEqual([
      { front: "0-front", back: "0-back" },
      { front: "0-front", back: "0-back" },
      { front: "0-front", back: "0-back" },
      { front: "1-front", back: null },
    ]);
  });
});

describe("cardSizeChange", () => {
  const standard = { widthMm: 63, heightMm: 88 };

  it("leaves a matching size alone", () => {
    expect(
      cardSizeChange(standard, { cardWidth: "63", cardHeight: "88.0" }),
    ).toEqual({ kind: "same" });
  });

  it("takes 63 x 88 as this app's Standard, already set", () => {
    expect(
      cardSizeChange(standard, { cardWidth: "62.992", cardHeight: "87.884" }),
    ).toEqual({ kind: "same" });
  });

  it("switches to a named size", () => {
    expect(
      cardSizeChange(standard, { cardWidth: "70", cardHeight: "120" }),
    ).toEqual({
      kind: "change",
      cardWidth: "62.992",
      cardHeight: "87.884",
      named: "standard",
    });
  });

  it("sets a custom size the settings can hold", () => {
    expect(
      cardSizeChange(
        { widthMm: 57.5, heightMm: 89 },
        { cardWidth: "63", cardHeight: "88" },
      ),
    ).toEqual({
      kind: "change",
      cardWidth: "57.5",
      cardHeight: "89",
      named: null,
    });
  });

  it("leaves a size too large to print alone", () => {
    expect(
      cardSizeChange(
        { widthMm: 300, heightMm: 400 },
        { cardWidth: "63", cardHeight: "88" },
      ),
    ).toEqual({ kind: "unsupported" });
  });
});

describe("cardAnvilPrintFileName", () => {
  it("names a face after its card, safely", () => {
    const card = item(0, {
      card: { name: 'Fire // Ice: "Split"' },
      back: image("image/jpeg"),
    });
    expect(cardAnvilPrintFileName(card, "front")).toBe("Fire  Ice Split.png");
    expect(cardAnvilPrintFileName(card, "back")).toBe(
      "Fire  Ice Split (back).jpg",
    );
    expect(cardAnvilPrintFileName(item(4), "front")).toBe("card 5.png");
  });
});

// Card Anvil's cards come with bleed and are cached as they are; this is the
// same judgement the uploader would make of them.
describe("a Card Anvil card's bleed", () => {
  it("already has bleed by this app's measure", () => {
    expect(needsBleed(3264, 4440, 63, 88)).toBe(false);
  });
});
