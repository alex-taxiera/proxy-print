/**
 * Where a web PDF export's bytes go as it is written, so the browser never
 * has to hold the whole file (the approach Card Anvil takes for its zips):
 *
 * - Chrome and Edge can save straight to a file the user picks
 *   (`showSaveFilePicker`).
 * - Firefox and Safari 26+ can't, but can write to the origin private file
 *   system (OPFS): the site's own storage, on disk. The PDF streams into a
 *   file there, and the download reads that file from disk.
 * - Where neither works, the caller merges in memory as before.
 */
import { downloadBlob } from "@/utils/download-blob";
import { PdfUserError } from "@/utils/pdf-user-error";

export type FileTarget = {
  /** Shown in Sentry: which of the two this export used. */
  kind: "picked" | "opfs";
  write(bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  /** Completes the file: saved where picked, or handed to a download. */
  close(): Promise<void>;
  /** Drops what was written. Never rejects. */
  abort(): Promise<void>;
};

/** Names every PDF an export writes to OPFS, so old ones can be found. */
const EXPORT_FILE_PREFIX = "print-my-proxy-export-";

// Not in lib.dom; Chromium only.
type SaveFilePickerWindow = Window & {
  showSaveFilePicker(options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }): Promise<FileSystemFileHandle>;
};

const canPickSaveFile = (w: Window): w is SaveFilePickerWindow =>
  "showSaveFilePicker" in w;

// Listing a directory is in lib.dom's async-iterable part, which this
// project doesn't load.
type ListableDirectory = FileSystemDirectoryHandle & {
  keys(): AsyncIterableIterator<string>;
};

const canList = (
  directory: FileSystemDirectoryHandle,
): directory is ListableDirectory => "keys" in directory;

/**
 * Opens where to write `fileName`. Call it while the click that started the
 * export still counts as user activation: Chrome refuses the save picker
 * otherwise. `null` means the user cancelled the picker, `undefined` that
 * this browser can't stream to disk.
 */
export const openFileTarget = async (
  fileName: string,
): Promise<FileTarget | null | undefined> => {
  if (typeof window !== "undefined" && canPickSaveFile(window)) {
    const picked = await pickedFileTarget(window, fileName);
    // Refused (e.g. the activation had expired): OPFS still keeps it on disk.
    if (picked !== undefined) return picked;
  }
  return opfsTarget(fileName);
};

const pickedFileTarget = async (
  w: SaveFilePickerWindow,
  fileName: string,
): Promise<FileTarget | null | undefined> => {
  let handle: FileSystemFileHandle;
  try {
    handle = await w.showSaveFilePicker({
      suggestedName: fileName,
      types: [
        {
          description: "PDF document",
          accept: { "application/pdf": [".pdf"] },
        },
      ],
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return null;
    }
    return undefined;
  }
  let writable: FileSystemWritableFileStream;
  try {
    writable = await handle.createWritable();
  } catch {
    return undefined;
  }
  return {
    kind: "picked",
    write: (bytes) => explainPickedFileFailure(writable.write(bytes)),
    close: () => explainPickedFileFailure(writable.close()),
    abort: () => writable.abort().catch(() => undefined),
  };
};

/**
 * Says what the user can do when the computer won't let the PDF be written
 * to the file they picked. Chromium writes to a temporary file beside it and
 * moves that into place at the end, and passes on the operating system's
 * failures as these DOMExceptions:
 *
 * - `NotFoundError`: something else on the computer (a sync app, antivirus,
 *   the user) moved or deleted either file first.
 * - `QuotaExceededError`: the disk ran out of space. A picked file has no
 *   browser quota; this is the disk itself.
 * - `InvalidStateError`: the operating system refused the write or the move
 *   for another reason, as Windows does when another program has the file
 *   open (a PDF viewer showing the last export, say).
 * - `NoModificationAllowedError`: the operating system denied access: the
 *   file is read-only, or the folder is one the browser may not write to,
 *   as Windows' Controlled folder access makes Documents and Desktop.
 * - `AbortError`: the browser stopped the save itself. Its security checks
 *   blocked the finished file ("Aborted due to security policy."), or the
 *   write to disk broke off ("Failed to write data to data pipe."), as when
 *   antivirus or a sync app interrupts it. The page never aborts the
 *   writable (except through `abort()`, which ignores its errors).
 */
const explainPickedFileFailure = async <T>(
  operation: Promise<T>,
): Promise<T> => {
  try {
    return await operation;
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    if (error.name === "NotFoundError") {
      throw new PdfUserError(
        "The file the PDF was being saved to was moved or deleted while it was written, perhaps by a sync app or antivirus. Try again, or save it to a different folder.",
        { cause: error },
      );
    }
    if (error.name === "QuotaExceededError") {
      throw new PdfUserError(
        "The disk you're saving the PDF to is full. Free some space, save it to a different drive, or make the PDF smaller: lower Max DPI, turn on JPG conversion, or print fewer pages at once.",
        { cause: error },
      );
    }
    if (error.name === "InvalidStateError") {
      throw new PdfUserError(
        "Your computer wouldn't let the PDF be written to the file you picked. If that file is open in another program, such as a PDF viewer, close it and try again, or save under a different name.",
        { cause: error },
      );
    }
    if (error.name === "NoModificationAllowedError") {
      throw new PdfUserError(
        "Your computer didn't allow the browser to save to that folder or file. It may be read-only or protected, as Windows protects Documents and Desktop from browsers when Controlled folder access is on. Save it somewhere else, such as Downloads.",
        { cause: error },
      );
    }
    if (error.name === "AbortError") {
      throw new PdfUserError(
        "Your browser stopped saving the PDF to the file you picked. Its security settings may have blocked the file, or antivirus or a sync app may have interrupted the save. Try again, or save it somewhere else, such as Downloads.",
        { cause: error },
      );
    }
    throw error;
  }
};

const opfsTarget = async (
  fileName: string,
): Promise<FileTarget | undefined> => {
  const root = await opfsRoot();
  if (!root) return undefined;
  // The browser lets a site keep only so much, so two large exports might not
  // fit side by side: an earlier export's file goes now. Its download copied
  // it to Downloads long ago, unless this export started straight after.
  await removeExportFiles(root);

  const name = `${EXPORT_FILE_PREFIX}${String(Date.now())}-${Math.random().toString(36).slice(2, 10)}.pdf`;
  let handle: FileSystemFileHandle;
  let writable: FileSystemWritableFileStream;
  try {
    handle = await root.getFileHandle(name, { create: true });
    // Safari before 26 can only write to OPFS from a worker.
    if (!("createWritable" in handle)) {
      await root.removeEntry(name).catch(() => undefined);
      return undefined;
    }
    writable = await handle.createWritable();
  } catch {
    await root.removeEntry(name).catch(() => undefined);
    return undefined;
  }

  return {
    kind: "opfs",
    write: (bytes) => explainStorageFailure(writable.write(bytes)),
    close: async () => {
      await explainStorageFailure(writable.close());
      // Read from disk as it downloads. Removed by the next export or the
      // next visit (see `removeExportFiles`): there's no telling when the
      // download is done with it.
      await downloadBlob(
        await explainStorageFailure(handle.getFile()),
        fileName,
      );
    },
    abort: async () => {
      await writable.abort().catch(() => undefined);
      await root.removeEntry(name).catch(() => undefined);
    },
  };
};

/**
 * Says what the user can do when the site's storage gives out under a large
 * PDF, rather than passing on the browser's bare error.
 */
const explainStorageFailure = async <T>(operation: Promise<T>): Promise<T> => {
  try {
    return await operation;
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    if (error.name === "QuotaExceededError") {
      throw new PdfUserError(
        "The PDF is bigger than your browser lets this site store. Lower Max DPI, turn on JPG conversion, or print fewer pages at once.",
        { cause: error },
      );
    }
    // Safari's word for a file it lost under the PDF, as iOS does when the
    // device runs low on space.
    if (error.name === "NotReadableError") {
      throw new PdfUserError(
        "Your browser couldn't keep the PDF in storage while saving it, which usually means the device is low on space. Free some up, lower Max DPI or turn on JPG conversion, or print fewer pages at once.",
        { cause: error },
      );
    }
    throw error;
  }
};

/**
 * Removes every PDF earlier exports left in the site's own storage. Called
 * as an export starts and once as the app loads; never rejects.
 */
export const removeExportFiles = async (
  root?: FileSystemDirectoryHandle,
): Promise<void> => {
  const directory = root ?? (await opfsRoot());
  if (!directory || !canList(directory)) return;
  try {
    // Listed first: removing entries while iterating isn't defined.
    const names: string[] = [];
    for await (const name of directory.keys()) {
      if (name.startsWith(EXPORT_FILE_PREFIX)) names.push(name);
    }
    for (const name of names) {
      await directory.removeEntry(name).catch(() => undefined);
    }
  } catch {
    // Storage the browser won't list is storage this can't tidy.
  }
};

const opfsRoot = async (): Promise<FileSystemDirectoryHandle | undefined> => {
  // Older browsers and insecure pages have no OPFS.
  if (
    typeof navigator === "undefined" ||
    !("storage" in navigator) ||
    !("getDirectory" in navigator.storage)
  ) {
    return undefined;
  }
  try {
    return await navigator.storage.getDirectory();
  } catch {
    // e.g. private browsing, where Firefox has no OPFS.
    return undefined;
  }
};
