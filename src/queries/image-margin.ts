import type { QueryKey } from "@tanstack/react-query";

import { needsBleedFromFile } from "@/utils/add-bleed";
import { renderCardImage } from "@/utils/card-image";

import {
  scryfallImagesQueryKey,
  type ImageQueryData,
  type MarginChoice,
} from "./images";

/** Each holds canvases of its full size, which upscaled cards make large. */
export const MAX_CONCURRENT_RENDERS = 3;

export type EditableImageQueryData = Extract<
  ImageQueryData,
  { original: Blob }
>;

/** Whether an image's original is kept, so that it can be drawn again. */
export const isEditableImage = (
  data: ImageQueryData | undefined,
): data is EditableImageQueryData => data !== undefined && "original" in data;

/** Whether an image has to be given a margin, by choice or by looking. */
const getNeedsBleed = async (
  queryKey: QueryKey,
  original: Blob,
  choice: MarginChoice,
  cardWidthMm: number,
  cardHeightMm: number,
): Promise<boolean> => {
  if (choice !== "auto") return choice === "no";
  // Scryfall's images are always the bare card.
  if (queryKey[1] === scryfallImagesQueryKey()[1]) return true;
  return needsBleedFromFile(original, cardWidthMm, cardHeightMm);
};

/**
 * Draws an image again for a card size and a margin choice, by default the one
 * it has. Returns only what that changes.
 */
export const rerenderImage = async (
  queryKey: QueryKey,
  image: EditableImageQueryData,
  cardWidthMm: number,
  cardHeightMm: number,
  margin: MarginChoice = image.margin ?? "auto",
): Promise<Pick<EditableImageQueryData, "data" | "hasBleed" | "margin">> => {
  const hasBleed = await getNeedsBleed(
    queryKey,
    image.original,
    margin,
    cardWidthMm,
    cardHeightMm,
  );
  const data = await renderCardImage(
    image.upscaledOriginal ?? image.original,
    image.mimeType,
    cardWidthMm,
    cardHeightMm,
    { hasBleed, hasDarkenedEdges: image.hasDarkenedEdges },
  );
  return { data, hasBleed, margin };
};
