import { isBlobReadable } from "./is-blob-readable";
import { PdfUserError } from "./pdf-user-error";

/**
 * The error for a card whose image couldn't be loaded or decoded while
 * building a PDF, naming the card so the user knows which one to replace.
 *
 * The browser can lose the file behind a stored image (iOS clears it when the
 * device runs low on space), and only adding the card again brings it back:
 * that's the user's to fix, so it isn't reported. Any other failure is.
 */
export const cardImageError = async (
  imageName: string,
  blob: Blob,
  cause: unknown,
): Promise<Error> => {
  if (!(await isBlobReadable(blob))) {
    return new PdfUserError(
      `The browser lost its stored copy of the image for "${imageName}", which can happen when the device is low on space. Remove that card and add it again.`,
      { cause },
    );
  }
  return new Error(
    `Couldn't read the image for "${imageName}". Try removing and re-adding that card.`,
    { cause },
  );
};
