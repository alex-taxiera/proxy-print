import { isBlobReadable } from "./is-blob-readable";

type LocalImageLike = { file: Blob; hash: string };

const isLocalImageLike = (value: object): value is LocalImageLike =>
  "file" in value &&
  value.file instanceof Blob &&
  "hash" in value &&
  typeof value.hash === "string";

/**
 * Returns a copy of `value` in which every local image (`{ file, hash }`)
 * whose file can no longer be read is replaced by null, with how many were
 * dropped.
 *
 * IndexedDB fails a whole write when one blob in it can't be read, as when the
 * browser has lost a stored blob's file or a picked file changed on disk. Such
 * an image can't be shown or printed any more, so dropping it is what lets
 * the rest of the value be saved.
 */
export const dropUnreadableFiles = async <T>(
  value: T,
): Promise<{ value: T; dropped: number }> => {
  let dropped = 0;

  const visit = async (node: unknown): Promise<unknown> => {
    if (
      node === null ||
      typeof node !== "object" ||
      node instanceof Blob ||
      node instanceof ArrayBuffer ||
      ArrayBuffer.isView(node)
    ) {
      return node;
    }
    if (isLocalImageLike(node) && !(await isBlobReadable(node.file))) {
      dropped++;
      return null;
    }
    if (Array.isArray(node)) {
      return Promise.all(node.map(visit));
    }
    const entries = await Promise.all(
      Object.entries(node).map(
        async ([key, child]) => [key, await visit(child)] as const,
      ),
    );
    return Object.fromEntries(entries);
  };

  return { value: (await visit(value)) as T, dropped };
};
