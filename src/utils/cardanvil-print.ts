import { CARD_DIMENSIONS, type CardSize } from "@/context/SettingsContext";
import type { CardAnvilPrintItem } from "@/desktop/cardanvil-print";

/**
 * Pure helpers for turning a Card Anvil print job into a project, kept apart
 * from the desktop bridge so they can be tested in Node.
 */

/** The largest card size the settings accept, in mm. */
const MAX_CARD_MM = 250;

/**
 * The slots a job's cards fill, in order: each card once per copy, with its
 * own back when it has one. `imageFor` gives each face's image.
 */
export const expandCardAnvilPrintSlots = <T>(
  items: CardAnvilPrintItem[],
  imageFor: (item: CardAnvilPrintItem, face: "front" | "back") => T | null,
): { front: T | null; back: T | null }[] =>
  items.flatMap((item) => {
    const slot = {
      front: imageFor(item, "front"),
      back: item.back ? imageFor(item, "back") : null,
    };
    return Array.from({ length: Math.max(1, item.quantity) }, () => ({
      ...slot,
    }));
  });

/** Millimetres as the settings write them: no trailing zeros. */
const mmString = (mm: number) => String(Math.round(mm * 100) / 100);

/**
 * What to do about the card size for a job of cards `size` big, with the
 * settings at `current`: nothing, switch to one of the named sizes, or set a
 * custom size. A size the settings can't hold is left alone.
 */
export const cardSizeChange = (
  size: { widthMm: number; heightMm: number },
  current: { cardWidth: string; cardHeight: string },
):
  | { kind: "same" }
  | { kind: "unsupported" }
  | {
      kind: "change";
      cardWidth: string;
      cardHeight: string;
      named: CardSize | null;
    } => {
  const cardWidth = mmString(size.widthMm);
  const cardHeight = mmString(size.heightMm);
  if (
    Number(current.cardWidth) === Number(cardWidth) &&
    Number(current.cardHeight) === Number(cardHeight)
  ) {
    return { kind: "same" };
  }
  const fits = (mm: number) => mm >= 1 && mm <= MAX_CARD_MM;
  if (!fits(size.widthMm) || !fits(size.heightMm)) {
    return { kind: "unsupported" };
  }
  const named =
    (Object.keys(CARD_DIMENSIONS) as CardSize[]).find(
      (key) =>
        CARD_DIMENSIONS[key].width === Number(cardWidth) &&
        CARD_DIMENSIONS[key].height === Number(cardHeight),
    ) ?? null;
  return { kind: "change", cardWidth, cardHeight, named };
};

/** A file name for one face of a card, from its name where it has one. */
export const cardAnvilPrintFileName = (
  item: CardAnvilPrintItem,
  face: "front" | "back",
): string => {
  const image = face === "front" ? item.front : (item.back ?? item.front);
  const extension = image.mime === "image/jpeg" ? "jpg" : "png";
  const stem = (item.card?.name ?? `card ${item.index + 1}`)
    .replace(/[\\/:*?"<>|]/g, "")
    .trim();
  return `${stem || "card"}${face === "back" ? " (back)" : ""}.${extension}`;
};
