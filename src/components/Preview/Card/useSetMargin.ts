import { useQueryClient, type QueryKey } from "@tanstack/react-query";

import { toaster } from "@/components/ui/toaster";

import type { Image } from "@/context/ImagesContext";
import {
  isEditableImage,
  MAX_CONCURRENT_RENDERS,
  rerenderImage,
} from "@/queries/image-margin";
import {
  getQueryKeyForImage,
  getQueryKeyForImageData,
  type ImageQueryData,
  type MarginChoice,
} from "@/queries/images";
import { useSettingsStore } from "@/store/settingsStore";
import { forEachLimited } from "@/utils/for-each-limited";
import { formatCount } from "@/utils/pluralize";

/**
 * The default card back's image belongs to no project, so nothing saves what
 * is chosen for it. Keep that with the card back in settings.
 */
const rememberForCardBack = (queryKey: QueryKey, margin: MarginChoice) => {
  const { defaultCardBack, setDefaultCardBack } = useSettingsStore.getState();
  if (
    defaultCardBack &&
    !("id" in defaultCardBack) &&
    JSON.stringify(getQueryKeyForImageData(defaultCardBack)) ===
      JSON.stringify(queryKey)
  ) {
    setDefaultCardBack({ ...defaultCardBack, margin });
  }
};

/** Sets whether images have their margin, and draws them again to suit. */
export const useSetMargin = () => {
  const queryClient = useQueryClient();

  return async (images: Image[], margin: MarginChoice) => {
    const { cardWidth, cardHeight } = useSettingsStore.getState().settings;
    // Copies of a card share one image.
    const queryKeys = new Map(
      images.map((image) => {
        const queryKey = getQueryKeyForImage(image);
        return [JSON.stringify(queryKey), queryKey];
      }),
    );

    let failed = 0;
    await forEachLimited(
      [...queryKeys.values()],
      MAX_CONCURRENT_RENDERS,
      async (queryKey) => {
        const image = queryClient.getQueryData<ImageQueryData>(queryKey);
        if (!isEditableImage(image)) return;
        const set = (next: ImageQueryData) =>
          queryClient.setQueryData<ImageQueryData>(queryKey, next);

        set({ ...image, isProcessing: true });
        try {
          const next = await rerenderImage(
            queryKey,
            image,
            Number(cardWidth),
            Number(cardHeight),
            margin,
          );
          set({ ...image, ...next, isProcessing: false });
          rememberForCardBack(queryKey, margin);
        } catch (error) {
          // Keep the image it had, so it doesn't stay stuck processing.
          set({ ...image, isProcessing: false });
          console.error("Couldn't change an image's margin", queryKey, error);
          failed++;
        }
      },
    );

    if (failed === 0) return;
    toaster.create({
      type: "error",
      title: `Couldn't change the margin of ${formatCount(failed, "image")}`,
      description:
        "They couldn't be read, or were too large to process. Try again, or remove those cards and add their images again.",
    });
  };
};
