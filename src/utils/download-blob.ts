import * as Sentry from "@sentry/react";

import { toaster } from "@/components/ui/toaster";

import { saveBlobToDisk } from "@/desktop/save-file";
import { IS_DESKTOP } from "@/desktop/window";

/**
 * Hands a file to the user: a browser download, or on desktop a save dialog
 * and a write to the chosen path. Resolves once the file is written, to false
 * if the user cancelled the dialog or the write failed (already toasted and
 * reported). Never rejects.
 *
 * The browser gives no signal for a download, so on the web this resolves to
 * true as soon as the download starts.
 */
/** How long a download's object URL outlives the click. */
const REVOKE_DELAY_MS = 60_000;

export const downloadBlob = async (
  blob: Blob,
  fileName: string,
): Promise<boolean> => {
  if (IS_DESKTOP) {
    // Webviews don't reliably honour blob-anchor downloads, so the desktop
    // app asks where to save and writes the file itself.
    try {
      return await saveBlobToDisk(blob, fileName);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      // Tauri rejects with plain strings, so wrap them for a stack and a
      // stable issue in Sentry.
      Sentry.captureException(
        new Error(`Couldn't save file: ${message}`, { cause: error }),
        {
          tags: { "file.extension": /\.([a-z0-9]+)$/i.exec(fileName)?.[1] },
          extra: { fileSize: blob.size },
        },
      );
      toaster.create({
        type: "error",
        title: `Couldn't save ${fileName}`,
        description: message,
      });
      return false;
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  // Firefox can start the download after click() returns, and fails one
  // whose URL is already gone: likeliest for a large file.
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
  return true;
};
