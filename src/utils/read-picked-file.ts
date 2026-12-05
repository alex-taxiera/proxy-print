import { createFileHash } from "./create-file-hash";

/**
 * Copies a file the user picked or dropped into memory, and hashes it.
 *
 * A picked `File` is only a reference to the file on disk, read again each
 * time it is used. If the file changes or goes away after it was picked (a
 * downloader overwriting it, a sync client making it online-only), every
 * later read fails with NotReadableError, and the card can't be shown or
 * printed. Reading it once, while it is known to be there, avoids that.
 */
export const readPickedFile = async (
  file: File,
): Promise<{ file: File; hash: string }> => {
  const copy = new File([await file.arrayBuffer()], file.name, {
    type: file.type,
    lastModified: file.lastModified,
  });
  return { file: copy, hash: await createFileHash(copy) };
};
