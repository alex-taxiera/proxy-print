import type { QueryClient, QueryKey } from "@tanstack/react-query";

import { useCardSizeRedrawStore } from "@/store/cardSizeRedrawStore";
import { useSettingsStore } from "@/store/settingsStore";
import { forEachLimited } from "@/utils/for-each-limited";

import {
  isEditableImage,
  MAX_CONCURRENT_RENDERS,
  rerenderImage,
} from "./image-margin";
import { imagesQueryKey, type ImageQueryData } from "./images";

/** How long the size has to stay put: typing passes through sizes on its way. */
export const REDRAW_DELAY_MS = 400;

let latest = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const redrawImage = async (
  queryClient: QueryClient,
  queryKey: QueryKey,
  isCurrent: () => boolean,
) => {
  const { cardWidth, cardHeight } = useSettingsStore.getState().settings;
  while (isCurrent()) {
    const image = queryClient.getQueryData<ImageQueryData>(queryKey);
    // Cards without an original can't be drawn again: MPCFill's, and imported
    // ones (see src/utils/transfer), which are bundled as rendered.
    if (!isEditableImage(image)) return;
    try {
      const next = await rerenderImage(
        queryKey,
        image,
        Number(cardWidth),
        Number(cardHeight),
      );
      if (!isCurrent()) return;
      // Changed in the meantime, such as its margin: draw what it is now.
      if (queryClient.getQueryData<ImageQueryData>(queryKey) !== image) {
        continue;
      }
      queryClient.setQueryData<ImageQueryData>(queryKey, { ...image, ...next });
    } catch (error) {
      // One image the browser can't decode (or whose stored file is gone)
      // keeps its old render instead of stopping the rest.
      console.warn("Couldn't redraw an image for the new card size", error);
    }
    return;
  }
};

/**
 * Draws every card again for the card size in settings, once it has stopped
 * changing. A newer call replaces one that is waiting or under way.
 */
export const scheduleCardSizeRedraw = (queryClient: QueryClient) => {
  const id = ++latest;
  const isCurrent = () => id === latest;

  clearTimeout(timer);
  useCardSizeRedrawStore.setState({ isRedrawing: true });
  timer = setTimeout(() => {
    const queryKeys = queryClient
      .getQueriesData<ImageQueryData>({ queryKey: imagesQueryKey() })
      .map(([queryKey]) => queryKey);
    void forEachLimited(queryKeys, MAX_CONCURRENT_RENDERS, (queryKey) =>
      redrawImage(queryClient, queryKey, isCurrent),
    ).finally(() => {
      if (isCurrent()) {
        useCardSizeRedrawStore.setState({ isRedrawing: false });
      }
    });
  }, REDRAW_DELAY_MS);
};
