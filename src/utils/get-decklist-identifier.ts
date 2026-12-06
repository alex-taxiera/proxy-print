import type { ParsedCard } from "./parse-decklist";

/**
 * Scryfall rejects a whole collection lookup when any set code in it isn't
 * 3–6 characters long.
 */
const isScryfallSetCode = (code: string | undefined): code is string =>
  code !== undefined && code.length >= 3 && code.length <= 6;

/**
 * The Scryfall lookup for one decklist line. A set code Scryfall can't take,
 * such as an old abbreviation like "FE" for Fallen Empires, is left out with
 * its collector number, so that card is found by name and the rest of the
 * list still imports.
 */
export const getDecklistIdentifier = (card: ParsedCard) => {
  const set = isScryfallSetCode(card.setCode) ? card.setCode : undefined;
  return {
    name: card.name,
    set,
    collector_number: set ? card.cardNumber : undefined,
  };
};
