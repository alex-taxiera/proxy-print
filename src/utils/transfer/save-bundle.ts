import { toaster } from "@/components/ui/toaster";

import { IS_DESKTOP } from "@/desktop/window";
import { saveFile } from "@/utils/download-blob";
import { formatSize } from "@/utils/format-size";

import {
  type BuildBundleInput,
  BUNDLE_MIME_TYPE,
  bundleContentSize,
  writeBundle,
} from "./build-bundle";

/** How often the progress toast may change while the bundle is written. */
const PROGRESS_INTERVAL_MS = 200;

/** How long the "saved" toast stays up. */
const DONE_DURATION_MS = 5000;

/**
 * Exports a bundle as `fileName`, with a toast that shows how far along it is
 * and then that it's done. On desktop the save dialog comes first, and the
 * toast only appears once a place is picked; `collect` runs after that, so a
 * large project doesn't keep the dialog waiting.
 *
 * Resolves to false if the user cancelled the dialog or the save failed
 * (already reported, as with `saveFile`). Rejects only on the web, if the
 * bundle can't be built.
 */
export const saveBundle = async (
  fileName: string,
  title: string,
  collect: () => Promise<BuildBundleInput> | BuildBundleInput,
): Promise<boolean> => {
  let toastId: string | undefined;
  let saved = false;

  try {
    saved = await saveFile(fileName, BUNDLE_MIME_TYPE, async (sink) => {
      toastId = toaster.create({
        type: "loading",
        closable: false,
        duration: Infinity,
        title,
        description: "Collecting files…",
      });
      const id = toastId;
      const input = await collect();

      const total = bundleContentSize(input);
      let written = 0;
      let shownAt = 0;
      const show = () => {
        shownAt = Date.now();
        const done = Math.min(written, total);
        toaster.update(id, {
          description: `${formatSize(done)} of ${formatSize(total)}`,
          meta: { progress: done, totalProgressAmount: total },
        });
      };
      if (total > 0) show();

      await writeBundle(input, {
        write: (bytes) => {
          written += bytes.byteLength;
          if (total > 0 && Date.now() - shownAt >= PROGRESS_INTERVAL_MS) {
            show();
          }
          return sink.write(bytes);
        },
      });
      toaster.update(id, {
        description: "Finishing up…",
        meta: total > 0 ? { progress: total, totalProgressAmount: total } : {},
      });
    });
  } finally {
    if (toastId !== undefined && !saved) toaster.remove(toastId);
  }

  if (toastId !== undefined && saved) {
    toaster.update(toastId, {
      type: "success",
      title: IS_DESKTOP ? `Saved ${fileName}` : `Exported ${fileName}`,
      description: undefined,
      meta: {},
      closable: true,
      duration: DONE_DURATION_MS,
    });
  }
  return saved;
};
