import * as Sentry from "@sentry/react";

import { toaster } from "@/components/ui/toaster";

import { saveFailure, type SaveFailure } from "@/desktop/io-error";
import { saveBlobToDisk, saveToDisk } from "@/desktop/save-file";
import { IS_DESKTOP } from "@/desktop/window";
import { blobSink, type ByteSink } from "@/utils/byte-sink";

/** How long a download's object URL outlives the click. */
const REVOKE_DELAY_MS = 60_000;

/** What to do about a failed desktop save that isn't a bug. */
const SAVE_FAILURES: Record<SaveFailure, string> = {
  "disk full":
    "The disk you're saving to is full. Free some space, or save it to a different drive.",
  "folder denied":
    "Your computer didn't let Print My Proxy save to that folder. It may be read-only or protected, as Windows protects Documents and Desktop when Controlled folder access is on. Save it somewhere else, such as Downloads.",
  "file in use":
    "Your computer wouldn't let it replace the file you picked. If that file is open in another program, close it and try again, or save under a different name.",
};

/**
 * A desktop save failed: tell the user, and report it unless it was down to
 * their computer (a full disk, a protected folder, a file in use).
 */
const reportSaveFailure = (
  error: unknown,
  fileName: string,
  fileSize?: number,
) => {
  const failure = saveFailure(error);
  if (failure) {
    toaster.create({
      type: "error",
      title: `Couldn't save ${fileName}`,
      description: SAVE_FAILURES[failure],
    });
    return false;
  }
  const message = error instanceof Error ? error.message : String(error);
  // Tauri rejects with plain strings, so wrap them for a stack and a stable
  // issue in Sentry.
  Sentry.captureException(
    new Error(`Couldn't save file: ${message}`, { cause: error }),
    {
      tags: { "file.extension": /\.([a-z0-9]+)$/i.exec(fileName)?.[1] },
      extra: { fileSize },
    },
  );
  toaster.create({
    type: "error",
    title: `Couldn't save ${fileName}`,
    description: message,
  });
  return false;
};

/**
 * Hands a file to the user: a browser download, or on desktop a save dialog
 * and a write to the chosen path. Resolves once the file is written, to false
 * if the user cancelled the dialog or the write failed (already toasted and
 * reported). Never rejects.
 *
 * The browser gives no signal for a download, so on the web this resolves to
 * true as soon as the download starts.
 */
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
      return reportSaveFailure(error, fileName, blob.size);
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

/**
 * Like `downloadBlob`, for a file `write` makes as it goes. On desktop the
 * save dialog comes first and the bytes stream straight to the chosen file,
 * so a file of any size is never held whole; failures there are toasted and
 * reported, and resolve to false. On the web the bytes are gathered into a
 * Blob for the download, and a failure in `write` rejects.
 */
export const saveFile = async (
  fileName: string,
  type: string,
  write: (sink: ByteSink) => Promise<void>,
): Promise<boolean> => {
  if (IS_DESKTOP) {
    try {
      return await saveToDisk(fileName, write);
    } catch (error: unknown) {
      return reportSaveFailure(error, fileName);
    }
  }

  const { sink, toBlob } = blobSink();
  await write(sink);
  return downloadBlob(toBlob(type), fileName);
};
