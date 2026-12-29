import * as Sentry from "@sentry/react";

import { toaster } from "@/components/ui/toaster";

import {
  BrowserStorageFullError,
  PickedFileUnreadableError,
} from "./read-picked-file";

/**
 * A file the user picked or dropped couldn't be used: tell them, and report
 * it unless the file had simply gone (see `PickedFileUnreadableError`) or the
 * browser had no room for it (see `BrowserStorageFullError`).
 */
export const reportPickedFileError = (error: unknown, fileName: string) => {
  console.error(error);
  if (
    !(error instanceof PickedFileUnreadableError) &&
    !(error instanceof BrowserStorageFullError)
  ) {
    Sentry.captureException(error);
  }
  toaster.create({
    type: "error",
    title: `Couldn't add ${fileName}`,
    description: error instanceof Error ? error.message : undefined,
  });
};
