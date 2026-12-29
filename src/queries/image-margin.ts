import type { QueryClient, QueryKey } from "@tanstack/react-query";

import { useSettingsStore } from "@/store/settingsStore";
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

/**
 * Draws a cached image again for the card size in settings and the margin
 * chosen for it. Either can change while it's being drawn, so it's drawn until
 * what is stored is up to date, or until `isWanted` says to stop.
 */
export const redrawCachedImage = async (
  queryClient: QueryClient,
  queryKey: QueryKey,
  isWanted: () => boolean = () => true,
): Promise<void> => {
  while (isWanted()) {
    const image = queryClient.getQueryData<ImageQueryData>(queryKey);
    if (!isEditableImage(image)) return;
    const { cardWidth, cardHeight } = useSettingsStore.getState().settings;
    const next = await rerenderImage(
      queryKey,
      image,
      Number(cardWidth),
      Number(cardHeight),
    );
    if (!isWanted()) return;

    const { settings } = useSettingsStore.getState();
    if (
      queryClient.getQueryData<ImageQueryData>(queryKey) === image &&
      settings.cardWidth === cardWidth &&
      settings.cardHeight === cardHeight
    ) {
      queryClient.setQueryData<ImageQueryData>(queryKey, { ...image, ...next });
      return;
    }
  }
};

/**
 * Sets whether an image has its margin and draws it again to suit. If it can't
 * be drawn it keeps the choice and the look it had, and this throws.
 */
export const setImageMargin = async (
  queryClient: QueryClient,
  queryKey: QueryKey,
  margin: MarginChoice,
): Promise<void> => {
  const before = queryClient.getQueryData<ImageQueryData>(queryKey);
  if (!isEditableImage(before)) return;
  const update = (
    change: (image: EditableImageQueryData) => Partial<EditableImageQueryData>,
  ) =>
    queryClient.setQueryData<ImageQueryData>(queryKey, (image) =>
      isEditableImage(image) ? { ...image, ...change(image) } : image,
    );

  update(() => ({ margin, isProcessing: true }));
  try {
    await redrawCachedImage(queryClient, queryKey);
    update(() => ({ isProcessing: false }));
  } catch (error) {
    update((image) => ({
      // Unless another choice has been made since.
      margin: image.margin === margin ? before.margin : image.margin,
      isProcessing: false,
    }));
    throw error;
  }
};
