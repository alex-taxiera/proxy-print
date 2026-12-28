import { createFileHash } from "./create-file-hash";

/**
 * A file the user picked or dropped that the browser could no longer read:
 * moved, renamed or deleted since, or a sync client's online-only file that
 * wouldn't download. Its message says so and what to do; it isn't a bug.
 */
export class PickedFileUnreadableError extends Error {
  name = "PickedFileUnreadableError";

  constructor(fileName: string, options?: ErrorOptions) {
    super(
      `${fileName} couldn't be read. It may have been moved, renamed or deleted since you picked it, or be an online-only file (OneDrive, Google Drive, iCloud) that hasn't downloaded. Check it's still there, then pick it again.`,
      options,
    );
  }
}

/**
 * Chromium fails a read of a picked file that's gone with NotFoundError, and
 * of one that changed since it was picked with NotReadableError. Firefox
 * fails a read it couldn't finish with AbortError ("The operation was
 * aborted."): nothing here aborts a read, so it's the file, not the app.
 */
const FILE_GONE_ERRORS = new Set([
  "NotFoundError",
  "NotReadableError",
  "AbortError",
]);

const isFileGoneError = (error: unknown) =>
  error instanceof DOMException && FILE_GONE_ERRORS.has(error.name);

/**
 * Reads the bytes of a file the user picked or dropped. One that can't be
 * read any more rejects with `PickedFileUnreadableError`.
 */
export const readPickedBytes = async (file: File): Promise<ArrayBuffer> => {
  try {
    return await file.arrayBuffer();
  } catch (error) {
    if (isFileGoneError(error)) {
      throw new PickedFileUnreadableError(file.name, { cause: error });
    }
    throw error;
  }
};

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
  const copy = new File([await readPickedBytes(file)], file.name, {
    type: file.type,
    lastModified: file.lastModified,
  });
  return { file: copy, hash: await createFileHash(copy) };
};
