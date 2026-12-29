import {
  FetchQueryOptions,
  QueryCacheNotifyEvent,
  QueryFunction,
} from "@tanstack/react-query";

import {
  getIsGoogleImage,
  getIsLocalImage,
  getIsScryfallImage,
  Image,
  ImageData,
} from "@/context/ImagesContext";
import { Settings } from "@/context/SettingsContext";
import { scryfallImageSrc } from "@/desktop/scryfall";
import { IS_DESKTOP } from "@/desktop/window";
import { addBleedEdge, needsBleedFromFile } from "@/utils/add-bleed";
import { UpscaleMethod } from "@/utils/upscale-methods";

const MPC_BASE_URL = import.meta.env.DEV
  ? "/cdn-images"
  : "https://cdn.mpcautofill.com/images/google_drive/full";

const getMpcImageUri = (id: string) => {
  return `${MPC_BASE_URL}/${id}.jpg?dpi=1500&jpgQuality=100`;
};

const CLOUDFLARE_ORIGINS =
  typeof import.meta.env.VITE_CLOUDFLARE_ORIGINS === "string"
    ? import.meta.env.VITE_CLOUDFLARE_ORIGINS.split(",")
    : [];

export const getScryfallUris = (uri: string) => {
  // The desktop app loads Scryfall's images through Rust, not the webview,
  // and goes to Scryfall directly rather than through the mirrors.
  const desktopSrc = IS_DESKTOP ? scryfallImageSrc(uri) : null;
  if (desktopSrc) return [desktopSrc];

  return [
    ...CLOUDFLARE_ORIGINS.map((base) => uri.replace("cards.scryfall.io", base)),
    uri,
  ];
};

export const imagesQueryKey = () => ["images"] as const;

export const googleImagesQueryKey = () =>
  [...imagesQueryKey(), "google"] as const;

export const scryfallImagesQueryKey = () =>
  [...imagesQueryKey(), "scryfall"] as const;

export type ScryfallImageQueryKey = ReturnType<typeof scryfallImagesQueryKey>;

export const localImagesQueryKey = () =>
  [...imagesQueryKey(), "local"] as const;

export type LocalImageQueryKey = ReturnType<typeof localImagesQueryKey>;

export const getGoogleImageQueryKey = (uri: string) =>
  [...googleImagesQueryKey(), uri] as const;

export const getScryfallImageQueryKey = (uri: string) =>
  [...scryfallImagesQueryKey(), uri] as const;

export const getLocalImageQueryKey = (hash: string) =>
  [...localImagesQueryKey(), hash] as const;

/**
 * Whether an image includes its print margin: what the app finds, or what the
 * user says when it finds wrong.
 */
export type MarginChoice = "auto" | "yes" | "no";

type BaseImageQueryData = {
  data: Blob;
  mimeType: string;
};

export type GoogleImageQueryData = BaseImageQueryData;

export type ScryfallImageQueryData = BaseImageQueryData & {
  original: Blob;
  upscaledOriginal?: Blob;
  isUpscaled: boolean;
  /** Absent on data cached before methods existed, which was anime-fast. */
  upscaleMethod?: UpscaleMethod;
  hasBleed: boolean;
  /** Absent on data cached before edge darkening became its own action. */
  hasDarkenedEdges?: boolean;
  /** Absent on data cached before it could be chosen, which was auto. */
  margin?: MarginChoice;
  isProcessing?: boolean;
};

export type LocalImageQueryData = BaseImageQueryData & {
  original: File;
  upscaledOriginal?: Blob;
  isUpscaled: boolean;
  /** Absent on data cached before methods existed, which was anime-fast. */
  upscaleMethod?: UpscaleMethod;
  hasBleed: boolean;
  /** Absent on data cached before edge darkening became its own action. */
  hasDarkenedEdges?: boolean;
  /** Absent on data cached before it could be chosen, which was auto. */
  margin?: MarginChoice;
  isProcessing?: boolean;
};

export type ImageQueryData =
  | GoogleImageQueryData
  | ScryfallImageQueryData
  | LocalImageQueryData;

const buildGoogleImageQueryFn =
  (uri: string): QueryFunction<GoogleImageQueryData> =>
  async ({ signal }) => {
    const response = await fetch(uri, { signal });
    if (!response.ok) {
      throw new Error(`Image download failed (${response.status}): ${uri}`);
    }

    const contentType = response.headers.get("content-type");
    // Image queries never go stale, so caching an error page here would
    // leave a broken card that no retry can fix.
    if (contentType && !contentType.startsWith("image/")) {
      throw new Error(`Image download returned ${contentType}: ${uri}`);
    }

    const data = await response.blob();
    const mimeType = contentType || "image/jpeg";

    return { data, mimeType };
  };

const fetchScryfallImage = async (uris: string[], signal?: AbortSignal) => {
  for (const uri of uris) {
    const response = await fetch(uri, { signal });
    if (response.ok) {
      return response;
    }
  }
  throw new Error("Failed to fetch Scryfall image from all provided URIs");
};

const buildScryfallImageQueryFn =
  (
    uri: string,
    settings: Settings,
    margin?: MarginChoice,
  ): QueryFunction<ScryfallImageQueryData> =>
  async ({ signal }) => {
    const response = await fetchScryfallImage(getScryfallUris(uri), signal);

    const blob = await response.blob();
    const mimeType = response.headers.get("content-type") || "image/png";

    const hasBleed = margin !== "yes";
    const data = hasBleed
      ? await addBleedEdge(
          blob,
          mimeType,
          Number(settings.cardWidth),
          Number(settings.cardHeight),
        )
      : blob;

    return {
      original: blob,
      data,
      mimeType,
      isUpscaled: false,
      hasBleed,
      margin,
    };
  };

const buildLocalImageQueryFn =
  (
    file: File,
    settings: Settings,
    margin: MarginChoice = "auto",
  ): QueryFunction<LocalImageQueryData> =>
  async () => {
    const needsBleedEdge =
      margin === "auto"
        ? await needsBleedFromFile(
            file,
            Number(settings.cardWidth),
            Number(settings.cardHeight),
          )
        : margin === "no";
    const data = needsBleedEdge
      ? await addBleedEdge(
          file,
          file.type,
          Number(settings.cardWidth),
          Number(settings.cardHeight),
        )
      : file;
    return {
      original: file,
      data,
      mimeType: file.type,
      isUpscaled: false,
      hasBleed: needsBleedEdge,
      margin,
    };
  };

const baseQueryOptions: Pick<
  FetchQueryOptions<ImageQueryData>,
  "staleTime" | "gcTime" | "retry"
> = {
  staleTime: "static",
  gcTime: Infinity,
  retry: 3,
};

export const getQueryKeyForImageData = (image: ImageData) => {
  if ("hash" in image) return getLocalImageQueryKey(image.hash);
  if ("id" in image) return getGoogleImageQueryKey(image.id);
  return getScryfallImageQueryKey(image.uri);
};

export const getQueryKeyForImage = (image: Image) => {
  if (getIsLocalImage(image)) {
    return getLocalImageQueryKey(image.hash);
  }
  if (getIsGoogleImage(image)) {
    return getGoogleImageQueryKey(image.id);
  }
  if (getIsScryfallImage(image)) {
    return getScryfallImageQueryKey(image.uri);
  }
  throw new Error("Invalid image type");
};

export const getQueryDataForImage = (
  image: Image,
  settings: Settings,
): FetchQueryOptions<ImageQueryData> => {
  if (getIsLocalImage(image)) {
    return {
      queryKey: getLocalImageQueryKey(image.hash),
      queryFn: buildLocalImageQueryFn(image.file, settings, image.margin),
      ...baseQueryOptions,
    };
  }

  if (getIsGoogleImage(image)) {
    return {
      queryKey: getGoogleImageQueryKey(image.id),
      queryFn: buildGoogleImageQueryFn(getMpcImageUri(image.id)),
      ...baseQueryOptions,
    };
  }

  if (getIsScryfallImage(image)) {
    return {
      queryKey: getScryfallImageQueryKey(image.uri),
      queryFn: buildScryfallImageQueryFn(image.uri, settings, image.margin),
      ...baseQueryOptions,
    };
  }

  throw new Error("Invalid image type");
};

/** Whether a cache event is about an image, so what is shown may be stale. */
export const getIsImageCacheEvent = (event: QueryCacheNotifyEvent) => {
  const [scope] = event.query.queryKey as readonly unknown[];
  return (
    scope === imagesQueryKey()[0] &&
    (event.type === "updated" ||
      event.type === "added" ||
      event.type === "removed")
  );
};

/**
 * Changes when an image has been changed since it was saved: drawn again, or
 * its margin chosen, which doesn't always change how it's drawn.
 */
export const getImageSignature = (image: ImageQueryData): string => {
  const margin = "original" in image ? (image.margin ?? "auto") : "auto";
  return `${image.data.size}:${margin}`;
};
