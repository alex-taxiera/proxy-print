import { createStore, del, get, set } from "idb-keyval";

import type { ImageQueryData } from "@/queries/images";

import { isBlobReadable } from "./is-blob-readable";

const imageStore = createStore("proxy-print-image-cache", "images");
const toKey = (queryKey: readonly unknown[]) => JSON.stringify(queryKey);

export const persistImageQueryData = (
  queryKey: readonly unknown[],
  data: ImageQueryData,
) => set(toKey(queryKey), data, imageStore);

export const removeImageQueryData = (queryKey: readonly unknown[]) =>
  del(toKey(queryKey), imageStore);

/**
 * Read a cached image back. Returns null when there is nothing usable: no
 * entry, a store that can't be read, or blobs whose backing files the browser
 * has lost. Unusable entries are dropped so the image is fetched again.
 */
export const hydrateImageQueryData = async (
  queryKey: readonly unknown[],
): Promise<ImageQueryData | null> => {
  let data: ImageQueryData | undefined;
  try {
    data = await get<ImageQueryData>(toKey(queryKey), imageStore);
  } catch (error) {
    console.warn("Couldn't read cached image", queryKey, error);
    return null;
  }
  if (!data) return null;

  const blobs = [
    data.data,
    "original" in data ? data.original : undefined,
    "upscaledOriginal" in data ? data.upscaledOriginal : undefined,
  ].filter((blob): blob is Blob => blob instanceof Blob);
  const readable = await Promise.all(blobs.map(isBlobReadable));
  if (readable.every(Boolean)) return data;

  console.warn("Dropping unreadable cached image", queryKey);
  await removeImageQueryData(queryKey).catch(() => undefined);
  return null;
};
