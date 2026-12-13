import { describe, expect, it } from "vitest";

import { getDecklistIdentifier } from "./get-decklist-identifier";
import { parseDecklist } from "./parse-decklist";

const identifierFor = (line: string) =>
  getDecklistIdentifier(parseDecklist(line).cards[0]);

describe("getDecklistIdentifier", () => {
  it("keeps a set code and collector number Scryfall accepts", () => {
    expect(identifierFor("1 Lightning Bolt (M10) 146")).toEqual({
      name: "Lightning Bolt",
      set: "M10",
      collector_number: "146",
    });
  });

  it("looks a card up by name when its set code is too short for Scryfall", () => {
    expect(identifierFor("1 Hymn to Tourach (FE) 38a")).toEqual({
      name: "Hymn to Tourach",
      set: undefined,
      collector_number: undefined,
    });
  });

  it("looks a card up by name and set when its collector number is too long for Scryfall", () => {
    expect(
      getDecklistIdentifier({
        quantity: 1,
        name: "Brainstorm",
        setCode: "EMA",
        cardNumber: "12345678901",
        originalLine: "1 Brainstorm (EMA) 12345678901",
      }),
    ).toEqual({
      name: "Brainstorm",
      set: "EMA",
      collector_number: undefined,
    });
  });

  it("ignores an Archidekt category after the set code", () => {
    expect(identifierFor("1x Brainstorm (EMA) [Draw,Finisher]")).toEqual({
      name: "Brainstorm",
      set: "EMA",
      collector_number: undefined,
    });
  });

  it("looks a card up by name when it has no set code", () => {
    expect(identifierFor("4 Counterspell")).toEqual({
      name: "Counterspell",
      set: undefined,
      collector_number: undefined,
    });
  });
});
