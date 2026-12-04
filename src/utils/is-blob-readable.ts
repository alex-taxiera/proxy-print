/**
 * Whether a blob's bytes can still be read. Blobs restored from IndexedDB are
 * backed by files the browser can lose (disk cleanup, storage eviction); those
 * fail with NotReadableError only when something finally reads them.
 */
export const isBlobReadable = async (blob: Blob): Promise<boolean> => {
  try {
    await blob.slice(0, 1).arrayBuffer();
    return true;
  } catch {
    return false;
  }
};
