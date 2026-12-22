import { describe, expect, it } from "vitest";

import { CardSlot, ImageData } from "@/context/ImagesContext";

import {
  getCardIdentity,
  getChangePrintCards,
  getChangePrintSteps,
  getCopies,
  getScryfallSearchName,
} from "./change-print-queue";

const scryfall = (name: string, uri = name): ImageData => ({ name, uri });
const google = (name: string, query?: string): ImageData => ({
  id: name,
  name,
  query,
});
const local = (name: string): ImageData => ({
  file: new File([], name),
  hash: name,
});

const slot = (
  id: string,
  front: ImageData | null,
  back: ImageData | null = null,
): CardSlot => ({
  id,
  front: front && { ...front, uuid: id },
  back: back && { ...back, uuid: `${id}:back` },
  position: 0,
});

describe("getCardIdentity", () => {
  it("matches a card across sources", () => {
    const identity = getCardIdentity(scryfall("Urza's Tower"));
    expect(getCardIdentity(google("x.png", "urzas tower"))).toBe(identity);
    expect(getCardIdentity(local("urza's tower.jpg"))).toBe(identity);
  });

  it("keeps names apart that only differ in digits or brackets", () => {
    expect(getCardIdentity(local("IMG_1.png"))).not.toBe(
      getCardIdentity(local("IMG_2.png")),
    );
    expect(getCardIdentity(scryfall("Erase"))).not.toBe(
      getCardIdentity(scryfall("Erase (Not the Urza's Legacy One)")),
    );
  });

  it("keeps tokens apart from cards", () => {
    expect(getCardIdentity(google("x.png", "t:forest"))).not.toBe(
      getCardIdentity(scryfall("Forest")),
    );
  });

  it("has none for a name with nothing to compare", () => {
    expect(getCardIdentity(local("--.png"))).toBeNull();
  });
});

describe("getScryfallSearchName", () => {
  it("cleans up MPCFill and file names, and keeps Scryfall's", () => {
    expect(getScryfallSearchName(scryfall("Fire // Ice"))).toBe("Fire // Ice");
    expect(getScryfallSearchName(google("a.png", "t:treasure"))).toBe(
      "treasure",
    );
    expect(getScryfallSearchName(local("Forest (Full Art).png"))).toBe(
      "forest",
    );
  });
});

describe("stepping through cards", () => {
  const slots = [
    slot("a", scryfall("Forest", "1")),
    slot("b", scryfall("Opt")),
    slot("empty", null),
    slot("c", google("Forest.png", "forest")),
    slot("d", scryfall("Forest", "2"), scryfall("Back")),
  ];
  const ids = (cards: { slotId: string }[]) => cards.map((c) => c.slotId);

  it("only includes Scryfall fronts without MPCFill", () => {
    expect(ids(getChangePrintCards(slots, "front", null, false))).toEqual([
      "a",
      "b",
      "d",
    ]);
    expect(getChangePrintCards(slots, "back", null, false)).toEqual([]);
  });

  it("includes the default back for slots without their own", () => {
    const cards = getChangePrintCards(slots, "back", google("Logo.png"), true);
    expect(ids(cards)).toEqual(["a", "b", "c", "d"]);
    expect(ids(getCopies(cards, cards[0]))).toEqual(["a", "b", "c"]);
  });

  it("stops once per card when copies change together", () => {
    const cards = getChangePrintCards(slots, "front", null, true);
    const current = cards[3];
    expect(ids(getCopies(cards, current))).toEqual(["a", "c", "d"]);
    expect(ids(getChangePrintSteps(cards, current, false))).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
    expect(ids(getChangePrintSteps(cards, current, true))).toEqual(["d", "b"]);
  });
});
