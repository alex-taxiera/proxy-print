import * as Sentry from "@sentry/react";
import { invoke } from "@tauri-apps/api/core";

import { ChunkedWriter, writeBlob, type ByteSink } from "@/utils/byte-sink";

/**
 * Saving exports on desktop (`src-tauri/src/save_file.rs`): the native side
 * asks where to save, then takes the file a few megabytes at a time as it is
 * made, so the webview never holds or sends the whole file. (PDF exports
 * don't come through here; see `pdf-job.ts`.)
 */

/**
 * The most one IPC call carries. The native side refuses a write over
 * 256 MB, and some writes come in whole: a Blob's stream can yield it in one
 * chunk (the macOS app's did for a 534 MB zip), and a bundle passes an image
 * or base PDF on as it is. Larger writes go in slices.
 */
const MAX_WRITE_BYTES = 16 * 1024 * 1024;

/** A file the user picked, open for writing. */
type DesktopFile = ByteSink & {
  close(): Promise<void>;
  /** Drops what was written. Never rejects. */
  abort(): Promise<void>;
};

const openDesktopFile = async (
  fileName: string,
): Promise<DesktopFile | null> => {
  const id = await invoke<number | null>("save_file_open", { fileName });
  if (id === null) return null;
  return {
    write: async (bytes) => {
      // A slice is a view of the same bytes: no copy, and the IPC sends only
      // the view.
      for (let start = 0; start < bytes.length; start += MAX_WRITE_BYTES) {
        await invoke<void>(
          "save_file_write",
          bytes.subarray(start, start + MAX_WRITE_BYTES),
          { headers: { "x-save-file": String(id) } },
        );
      }
    },
    close: () => invoke<void>("save_file_close", { id }),
    abort: () => invoke<void>("save_file_abort", { id }).catch(() => undefined),
  };
};

/** Save dialogs are shown one at a time: stacked native dialogs are unusable. */
let queue: Promise<unknown> = Promise.resolve();

const saveNow = async (
  fileName: string,
  write: (sink: ByteSink) => Promise<void>,
) => {
  const file = await openDesktopFile(fileName);
  if (!file) return false;

  const extension = /\.([a-z0-9]+)$/i.exec(fileName)?.[1];
  let written = 0;
  try {
    await Sentry.startSpan(
      {
        name: "desktop.save-file",
        op: "file.write",
        attributes: { "file.extension": extension },
      },
      async (span) => {
        await write({
          write: async (bytes) => {
            written += bytes.length;
            await file.write(bytes);
          },
        });
        await file.close();
        span.setAttribute("file.size", written);
      },
    );
  } catch (error) {
    await file.abort();
    throw error;
  }
  return true;
};

/**
 * The desktop stand-in for a browser download: asks where to save, then
 * `write` streams the file there. Resolves to false when the user cancels the
 * dialog. Writes should be a few megabytes each (see `ChunkedWriter`).
 */
export const saveToDisk = (
  fileName: string,
  write: (sink: ByteSink) => Promise<void>,
) => {
  const result = queue.then(() => saveNow(fileName, write));
  queue = result.catch(() => undefined);
  return result;
};

/** Saves a Blob that already exists, reading it as it is written. */
export const saveBlobToDisk = (blob: Blob, fileName: string) =>
  saveToDisk(fileName, async (sink) => {
    const out = new ChunkedWriter(sink);
    await writeBlob(out, blob);
    await out.flush();
  });
