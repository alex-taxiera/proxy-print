import {
  CardSlot,
  getIsLocalImage,
  getIsScryfallImage,
  Image,
  ImageData,
} from "@/context/ImagesContext";
import {
  formatMpcFillQuery,
  normalizeMpcFillQuery,
  parseMpcFillQuery,
  stripImageExtension,
} from "@/queries/mpcfill/normalize-query";

export type CardFace = "front" | "back";

export const getImageName = (image: ImageData): string =>
  "file" in image ? image.file.name : image.name;

/**
 * What to search MPC Autofill for to find this card: its stored query, or its
 * name. May carry a card type prefix (`t:`, `b:`).
 */
export const getMpcFillSearchTerm = (image: ImageData): string =>
  ("id" in image && image.query) || stripImageExtension(getImageName(image));

/** The name to look this card up by on Scryfall, which ignores punctuation. */
export const getScryfallSearchName = (image: ImageData): string =>
  "uri" in image
    ? image.name
    : normalizeMpcFillQuery(
        parseMpcFillQuery(getMpcFillSearchTerm(image)).query,
      );

/**
 * A key shared by every copy of a card, whatever its art and wherever the
 * image came from, or null if the image has no usable name.
 *
 * MPC Autofill's normalisation drops digits and anything in brackets. That is
 * right for its own queries, but would make one card of "IMG_1.png" and
 * "IMG_2.png", or of "Erase" and "Erase (Not the Urza's Legacy One)", so other
 * names that have either are compared whole.
 */
export const getCardIdentity = (image: ImageData): string | null => {
  if ("id" in image && image.query) {
    const { query, cardType } = parseMpcFillQuery(image.query);
    const normalized = normalizeMpcFillQuery(query);
    if (normalized) return formatMpcFillQuery(normalized, cardType);
  }

  const name =
    "uri" in image ? image.name : stripImageExtension(getImageName(image));
  return /[\d()[\]]/.test(name)
    ? `name:${name.trim().toLowerCase()}`
    : normalizeMpcFillQuery(name) || null;
};

/** The image a slot shows on a face, counting the default card back. */
export const getFaceImage = (
  slot: CardSlot,
  face: CardFace,
  defaultCardBack: ImageData | null,
): Image | null => {
  if (face === "front") return slot.front;
  if (slot.back) return slot.back;
  return defaultCardBack && slot.front
    ? { ...defaultCardBack, uuid: `${slot.id}:back-preview` }
    : null;
};

/**
 * Whether the change print dialog can offer anything for an image. MPCFill
 * search is desktop only, which leaves the website with Scryfall fronts.
 */
export const getCanChangePrint = (
  image: Image,
  face: CardFace,
  hasMpcFill: boolean,
): boolean => hasMpcFill || (face === "front" && getIsScryfallImage(image));

export type ChangePrintCard = {
  slotId: string;
  image: Image;
  identity: string | null;
};

/** The cards the dialog can step through, in print order. */
export const getChangePrintCards = (
  sortedSlots: CardSlot[],
  face: CardFace,
  defaultCardBack: ImageData | null,
  hasMpcFill: boolean,
): ChangePrintCard[] =>
  sortedSlots.flatMap((slot) => {
    const image = getFaceImage(slot, face, defaultCardBack);
    return image && getCanChangePrint(image, face, hasMpcFill)
      ? [{ slotId: slot.id, image, identity: getCardIdentity(image) }]
      : [];
  });

/** Every copy of a card, itself included. */
export const getCopies = (
  cards: ChangePrintCard[],
  card: ChangePrintCard,
): ChangePrintCard[] =>
  card.identity === null
    ? [card]
    : cards.filter(({ identity }) => identity === card.identity);

/**
 * The stops the previous and next buttons make. When copies change together
 * there is one stop per card, at `current` for the card being looked at and
 * at the first copy for the rest.
 */
export const getChangePrintSteps = (
  cards: ChangePrintCard[],
  current: ChangePrintCard,
  changeCopiesTogether: boolean,
): ChangePrintCard[] => {
  if (!changeCopiesTogether) return cards;

  const seen = new Set<string>();
  return cards.flatMap((card) => {
    if (card.identity === null) return [card];
    if (seen.has(card.identity)) return [];
    seen.add(card.identity);
    return [card.identity === current.identity ? current : card];
  });
};

/** Whether an image is the given Scryfall or MPCFill picture. */
export const getIsSamePicture = (image: Image, key: string): boolean => {
  if (getIsLocalImage(image)) return false;
  return getIsScryfallImage(image) ? image.uri === key : image.id === key;
};
