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

/**
 * IndexedDB aborted the write without saying why. idb-keyval rejects with
 * the transaction's error, which is null for such an abort; Safari does it,
 * for one, when it drops the database connection. idb-keyval opens a new
 * connection for the next call, which usually works.
 */
const isAbortWithoutReason = (error: unknown) =>
  error == null || (error instanceof Error && error.name === "AbortError");

/**
 * Safari deleted the site's database under the open connection: the user
 * cleared website data, or Safari evicted it. WebKit fails the write with
 * an UnknownError, "Database deleted by request of the user", and closes
 * the connection. The page still holds the settings in memory, so the next
 * connection, which recreates the database, can save them again.
 */
const isDatabaseDeleted = (error: unknown) =>
  error instanceof Error &&
  error.name === "UnknownError" &&
  /database deleted/i.test(error.message);

/** Lets a dropped connection's close event run, so the retry opens a new one. */
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The failure as an Error, so the report says what happened. */
const asError = (error: unknown) =>
  error instanceof Error
    ? error
    : new Error(
        error == null
          ? "IndexedDB aborted the settings write without giving a reason"
          : "The settings write failed with a value that isn't an Error",
        { cause: error },
      );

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

  if (isAbortWithoutReason(error) || isDatabaseDeleted(error)) {
    await nextTask();
    try {
      await set(name, value);
      warnedStorageFull = false;
      return;
    } catch (retryError) {
      error = retryError;
    }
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
    Sentry.captureException(asError(error), {
      extra: await storageEstimate(),
    });
  }
}
