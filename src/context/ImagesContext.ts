import { createContext } from "react";

import type { MarginChoice } from "@/queries/images";

export type GoogleImageData = {
  id: string;
  name: string;
  /** MPCFill search query, kept so the card can be exported back to XML. */
  query?: string;
};

export type LocalImageData = {
  file: File;
  hash: string;
  /** Whether it has its margin, where known before it is loaded: chosen for
   * the default card back, or measured in the PDF it came from. */
  margin?: MarginChoice;
};

export type ScryfallImageData = {
  uri: string;
  name: string;
  /** Whether it has its margin, where known before it is loaded: chosen for
   * the default card back, or measured in the PDF it came from. */
  margin?: MarginChoice;
};

export type EmptyImageData = {
  name: "empty";
};

export type ImageData = GoogleImageData | LocalImageData | ScryfallImageData;

export type SlotInputData = {
  front: ImageData | null;
  back: ImageData | null;
};

export type ProjectData = {
  slots: SlotInputData[];
};

export type ProjectsMap = Record<string, ProjectData>;

export type BaseImage = {
  uuid: string;
};

export type Image = BaseImage & ImageData;

export type PossiblyEmptyImage = BaseImage & (ImageData | EmptyImageData);

export type CardSlot = {
  id: string;
  front: Image | null;
  back: Image | null;
  position: number;
};

export type CardSlotsMap = Map<string, CardSlot>;

export type LocalImage = BaseImage & LocalImageData;

export type DownloadableImage = {
  uuid: string;
} & (GoogleImageData | ScryfallImageData);

/** An image that could not be downloaded, or a local file that would not load. */
export type FailedImage = DownloadableImage | LocalImage;

export const getIsLocalImage = (image: PossiblyEmptyImage) => {
  return "file" in image;
};

export const getIsDownloadableImage = (image: PossiblyEmptyImage) => {
  return "id" in image || "uri" in image;
};

export const getIsGoogleImage = (image: PossiblyEmptyImage) => {
  return "id" in image;
};

export const getIsScryfallImage = (image: PossiblyEmptyImage) => {
  return "uri" in image;
};

export const getIsEmptyImage = (
  image: PossiblyEmptyImage,
): image is BaseImage & EmptyImageData => {
  return "name" in image && image.name === "empty";
};

export const getIsImage = (image: PossiblyEmptyImage): image is Image => {
  return !getIsEmptyImage(image);
};

export const getSortedSlots = (slots: CardSlotsMap): CardSlot[] => {
  return Array.from(slots.values()).sort((a, b) => a.position - b.position);
};

export const getFronts = (slots: CardSlotsMap): Image[] => {
  return getSortedSlots(slots)
    .map((slot) => slot.front)
    .filter((image): image is Image => image !== null);
};

export const getBacks = (slots: CardSlotsMap): Image[] => {
  return getSortedSlots(slots)
    .map((slot) => slot.back)
    .filter((image): image is Image => image !== null);
};

export type AddImagesOptions = {
  /**
   * Apply the upscale setting to cards that are already cached too. Set for
   * explicit decklist imports, so changing the setting and re-importing takes
   * effect; project loads and other adds keep cached images as they are.
   */
  upscaleCached?: boolean;
};

export type ImagesContextValue = {
  slots: CardSlotsMap;
  sortedSlots: CardSlot[];
  images: Image[];
  imagesWithError: FailedImage[];
  isRendering: boolean;
  setIsRendering: React.Dispatch<React.SetStateAction<boolean>>;
  onReorderSlots: (slotIds: string[], newPosition: number) => void;
  onReorder: (images: Image[], newIndex: number) => void;
  /** Move slots to an absolute index, inserting empty gap-filler slots if the
   * target index is beyond the current end of the list. */
  onMoveSlotToAbsoluteIndex: (
    slotIds: string[],
    targetAbsoluteIndex: number,
  ) => void;
  onAdd: (
    files: (LocalImageData | GoogleImageData | ScryfallImageData)[],
    index?: number,
    options?: AddImagesOptions,
  ) => void;
  /** Adds slots and returns their ids (e.g. to undo the add). */
  onAddSlots: (
    slots: SlotInputData[],
    index?: number,
    options?: AddImagesOptions,
  ) => string[];
  onAddBack: (
    slotId: string,
    data: LocalImageData | GoogleImageData | ScryfallImageData,
  ) => void;
  onAddBackToSlots: (
    slotIds: string[],
    data: LocalImageData | GoogleImageData | ScryfallImageData,
  ) => void;
  /**
   * Puts a Scryfall printing in every given slot, whatever was there before.
   * A printing without a back leaves the slots' backs alone. Rejects, leaving
   * the slots untouched, if an image can't be downloaded.
   */
  onReplaceScryfallPrinting: (
    slotIds: string[],
    data: { front: ScryfallImageData; back: ScryfallImageData | null },
  ) => Promise<void>;
  /**
   * Swaps one face of every given slot for an MPCFill image, whatever was
   * there before. Rejects, leaving the slots untouched, if the image can't be
   * downloaded.
   */
  onReplaceWithMpcFillImage: (
    slotIds: string[],
    face: "front" | "back",
    data: GoogleImageData,
  ) => Promise<void>;
  onRemoveBack: (slotId: string) => void;
  onRemoveBackFromSlots: (slotIds: string[]) => void;
  /** Swap front and back faces for slots that have their own back. */
  onFlipSlots: (slotIds: string[]) => void;
  onInsertEmptySlot: (position: number) => void;
  onError: (image: FailedImage) => void;
  onRemove: (uuid: string) => void;
  onClear: (uuids?: string[]) => void;
  onClearErrors: () => void;
  projects: ProjectsMap;
  activeProjectName: string | null;
  isProjectDirty: boolean;
  isLoadingProject: boolean;
  saveProject: (name: string) => void;
  loadProject: (name: string) => void;
  deleteProject: (name: string) => void;
};

export const ImagesContext = createContext<ImagesContextValue>({
  slots: new Map(),
  sortedSlots: [],
  images: [],
  imagesWithError: [],
  isRendering: false,
  setIsRendering: () => {},
  onReorderSlots: () => {},
  onReorder: () => {},
  onAdd: () => {},
  onAddSlots: () => [],
  onAddBack: () => {},
  onAddBackToSlots: () => {},
  onReplaceScryfallPrinting: async () => {},
  onReplaceWithMpcFillImage: async () => {},
  onRemoveBack: () => {},
  onRemoveBackFromSlots: () => {},
  onFlipSlots: () => {},
  onInsertEmptySlot: () => {},
  onMoveSlotToAbsoluteIndex: () => {},
  onError: () => {},
  onRemove: () => {},
  onClear: () => {},
  onClearErrors: () => {},
  projects: {},
  activeProjectName: null,
  isProjectDirty: false,
  isLoadingProject: false,
  saveProject: () => {},
  loadProject: () => {},
  deleteProject: () => {},
});
