/**
 * What the desktop app's commands reject with when the disk they write to is
 * full, in place of the operating system's message, which is in the user's
 * language. Keep in step with `DISK_FULL` in `src-tauri/src/io_error.rs`.
 */
export const DISK_FULL = "disk full";

export const isDiskFullError = (error: unknown) => error === DISK_FULL;
