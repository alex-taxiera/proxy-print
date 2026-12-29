/**
 * What the desktop app's commands reject with when a write to disk fails for
 * a reason the user can act on, in place of the operating system's message,
 * which is in the user's language. Keep in step with
 * `src-tauri/src/io_error.rs`.
 */

/** The disk being written to is full. */
export const DISK_FULL = "disk full";

/**
 * The folder the user picked to save in may not be written to: it's
 * read-only, or protected, as Windows' Controlled folder access protects
 * Documents and Desktop from apps it doesn't trust.
 */
export const FOLDER_DENIED = "folder denied";

/**
 * The file the user picked to save over couldn't be replaced: it's open in
 * another program, such as a PDF viewer, or it's read-only.
 */
export const FILE_IN_USE = "file in use";

export type SaveFailure =
  | typeof DISK_FULL
  | typeof FOLDER_DENIED
  | typeof FILE_IN_USE;

const SAVE_FAILURES: readonly unknown[] = [
  DISK_FULL,
  FOLDER_DENIED,
  FILE_IN_USE,
];

/** Which of the failures the user can act on a command rejected with, if any. */
export const saveFailure = (error: unknown): SaveFailure | undefined =>
  SAVE_FAILURES.includes(error) ? (error as SaveFailure) : undefined;
