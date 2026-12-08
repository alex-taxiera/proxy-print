import type { ParsedCard } from "./parse-decklist";

/**
 * Scryfall rejects a whole collection lookup when any set code in it isn't
 * 3–6 characters long.
 */
const isScryfallSetCode = (code: string | undefined): code is string =>
  code !== undefined && code.length >= 3 && code.length <= 6;

/** It does the same for a collector number longer than 10 characters. */
const isScryfallCollectorNumber = (
  number: string | undefined,
): number is string => number !== undefined && number.length <= 10;

/**
 * The Scryfall lookup for one decklist line. A set code Scryfall can't take,
 * such as an old abbreviation like "FE" for Fallen Empires, is left out with
 * its collector number, so that card is found by name and the rest of the
 * list still imports. A collector number it can't take is left out on its
 * own, so that card is found by name within its set.
 */
export const getDecklistIdentifier = (card: ParsedCard) => {
  const set = isScryfallSetCode(card.setCode) ? card.setCode : undefined;
  return {
    name: card.name,
    set,
    collector_number:
      set && isScryfallCollectorNumber(card.cardNumber)
        ? card.cardNumber
        : undefined,
  };
};
