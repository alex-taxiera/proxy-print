import * as Sentry from "@sentry/react";
import { set } from "idb-keyval";

import { toaster } from "@/components/ui/toaster";

import { dropUnreadableFiles } from "@/utils/drop-unreadable-files";
import { removeExportFiles } from "@/utils/pdf-output/file-targets";

// Zustand writes on every change and doesn't catch a failed write, so a
// failure would surface as an unhandled rejection, once per change. These
// keep the report and the warning to once until a write works again.
let reportedWriteFailure = false;
let warnedStorageFull = false;

const isQuotaError = (error: unknown) =>
  error instanceof Error && error.name === "QuotaExceededError";

/** How full the site's storage is, for the report; never rejects. */
const storageEstimate = async () => {
  try {
    const { usage, quota } = await navigator.storage.estimate();
    return { storageUsage: usage, storageQuota: quota };
  } catch {
    return {};
  }
};

/**
 * Saves the persisted settings, recovering what can be recovered. Never
 * rejects: a write that still fails is reported, and the user is told when
 * it's because the site's storage is full, as their saved projects and
 * presets would otherwise be lost on reload without a word.
 */
export async function writeSettings(name: string, value: unknown) {
  let error: unknown;
  try {
    await set(name, value);
    warnedStorageFull = false;
    return;
  } catch (writeError) {
    error = writeError;
  }

  if (isQuotaError(error)) {
    // A web PDF export streams into the site's own storage (see
    // file-targets), which shares this quota; a large one left behind can
    // fill it. It was downloaded when the export finished.
    await removeExportFiles();
    try {
      await set(name, value);
      return;
    } catch (retryError) {
      error = retryError;
    }
  }

  // One saved image whose file the browser can no longer read (its stored
  // copy was lost, or the picked file changed on disk) fails the whole write,
  // and every write after it. That image can't be shown or printed any more,
  // so save everything else without it.
  const { value: readable, dropped } = await dropUnreadableFiles(value);
  if (dropped > 0) {
    try {
      await set(name, readable);
      console.warn(
        `Saved settings without ${dropped} image(s) that can no longer be read`,
      );
      return;
    } catch (retryError) {
      error = retryError;
    }
  }

  console.error("Couldn't save settings", error);
  if (isQuotaError(error) && !warnedStorageFull) {
    warnedStorageFull = true;
    toaster.create({
      type: "error",
      title: "Couldn't save your settings",
      description:
        "Your browser has no room left for this site's data, so recent changes, including saved projects and presets, will be lost when you leave. Delete saved projects you no longer need, or export them first.",
      duration: 15_000,
    });
  }
  if (!reportedWriteFailure) {
    reportedWriteFailure = true;
    Sentry.captureException(error, { extra: await storageEstimate() });
  }
}
