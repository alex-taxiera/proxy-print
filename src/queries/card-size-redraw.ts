import type { QueryClient } from "@tanstack/react-query";

import { useCardSizeRedrawStore } from "@/store/cardSizeRedrawStore";
import { forEachLimited } from "@/utils/for-each-limited";

import { MAX_CONCURRENT_RENDERS, redrawCachedImage } from "./image-margin";
import { imagesQueryKey, type ImageQueryData } from "./images";

/** How long the size has to stay put: typing passes through sizes on its way. */
export const REDRAW_DELAY_MS = 400;

let latest = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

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
      redrawCachedImage(queryClient, queryKey, isCurrent).catch(
        // One image the browser can't decode (or whose stored file is gone)
        // keeps its old render instead of stopping the rest.
        (error: unknown) =>
          console.warn("Couldn't redraw an image for the new card size", error),
      ),
    ).finally(() => {
      if (isCurrent()) {
        useCardSizeRedrawStore.setState({ isRedrawing: false });
      }
    });
  }, REDRAW_DELAY_MS);
};
