import { useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { toaster } from "@/components/ui/toaster";

import { ImageSelectionContext } from "@/context/ImageSelectionContext";
import {
  GoogleImageData,
  Image,
  ImagesContext,
  LocalImageData,
  ScryfallImageData,
  getIsLocalImage,
} from "@/context/ImagesContext";
import { usePreviewData } from "@/hooks/usePreviewData";
import { useUpscaleImage } from "@/hooks/useUpscaleImage";
import {
  getIsDownloadableImageCacheEvent,
  ImageQueryData,
  getQueryKeyForImage,
} from "@/queries/images";
import { useSettingsStore } from "@/store/settingsStore";
import { renderCardImage } from "@/utils/card-image";
import { downloadBlob } from "@/utils/download-blob";
import { formatCount } from "@/utils/pluralize";
import { UpscaleMethod } from "@/utils/upscale-methods";
import ZipWorker from "@/workers/zip-worker?worker";

const getExtensionFromMimeType = (mimeType: string) => {
  const extension = mimeType.split("/").pop();
  return extension ? `.${extension}` : "";
};

const generateDownloadName = (name: string, uuid: string, mimeType: string) => {
  const nameHasExtension = /\.[a-zA-Z0-9]+$/.test(name);
  const extension = getExtensionFromMimeType(mimeType);
  if (nameHasExtension) {
    const lastDotIndex = name.lastIndexOf(".");
    if (lastDotIndex !== -1) {
      return `${name.slice(0, lastDotIndex)} (${uuid})${name.slice(lastDotIndex)}`;
    }
    return `${name} (${uuid})${extension}`;
  } else {
    return `${name} (${uuid})${extension}`;
  }
};

type ZipEntry = { name: string; image: Blob | File };

const useDownloadZip = () => {
  const [isDownloading, setIsDownloading] = useState(false);

  const downloadZip = (entries: ZipEntry[]) => {
    setIsDownloading(true);
    const toastId = toaster.create({
      type: "info",
      closable: false,
      duration: Infinity,
      title: "Downloading images",
    });

    // remove duplicate data based on url -- optional?
    const imageData = entries.filter(
      (data, index) =>
        index === entries.findIndex((t) => t.image === data.image),
    );

    const worker = new ZipWorker();
    worker.postMessage({ type: "zip", data: { imageData } });

    worker.onmessage = (e) => {
      const { type, data } = e.data as {
        type: string;
        data: { blob: Blob };
      };

      if (type === "zip") {
        toaster.remove(toastId);
        worker.terminate();
        setIsDownloading(false);
        void downloadBlob(
          data.blob,
          `print-my-proxy-download-${Date.now()}.zip`,
        );
      }
    };

    worker.onerror = (e) => {
      console.error("Worker error:", e.error);
      setIsDownloading(false);
      toaster.remove(toastId);
      worker.terminate();
    };
  };

  return {
    isDownloading,
    downloadZip,
  };
};

const hasOriginal = (
  queryData: ImageQueryData,
): queryData is ImageQueryData & {
  original: Blob | File;
  isUpscaled: boolean;
  hasBleed: boolean;
  hasDarkenedEdges?: boolean;
  upscaledOriginal?: Blob;
} => "original" in queryData;

type CardActionStates = {
  canAddBleed: boolean;
  canRemoveBleed: boolean;
  canUpscale: boolean;
  canRemoveUpscale: boolean;
  canDarkenEdges: boolean;
  canRemoveEdgeDarkening: boolean;
  canRevertToOriginal: boolean;
};

const defaultCardActionStates: CardActionStates = {
  canAddBleed: false,
  canRemoveBleed: false,
  canUpscale: false,
  canRemoveUpscale: false,
  canDarkenEdges: false,
  canRemoveEdgeDarkening: false,
  canRevertToOriginal: false,
};

const getCardActionStates = (
  images: Image[],
  queryClient: ReturnType<typeof useQueryClient>,
): CardActionStates => {
  if (images.length === 0) {
    return defaultCardActionStates;
  }

  const allData = images.map((image) =>
    queryClient.getQueryData<ImageQueryData>(getQueryKeyForImage(image)),
  );

  return {
    canAddBleed: allData.some((d) => d && hasOriginal(d) && !d.hasBleed),
    canRemoveBleed: allData.some((d) => d && hasOriginal(d) && d.hasBleed),
    canUpscale: allData.some((d) => d && hasOriginal(d) && !d.isUpscaled),
    canRemoveUpscale: allData.some((d) => d && hasOriginal(d) && d.isUpscaled),
    canDarkenEdges: allData.some(
      (d) => d && hasOriginal(d) && !d.hasDarkenedEdges,
    ),
    canRemoveEdgeDarkening: allData.some(
      (d) => d && hasOriginal(d) && d.hasDarkenedEdges,
    ),
    canRevertToOriginal: allData.some(
      (d) =>
        d &&
        hasOriginal(d) &&
        (d.isUpscaled || d.hasBleed || d.hasDarkenedEdges),
    ),
  };
};

export type UseCardActionsProps = {
  images: Image[];
  currentPage: number;
};

export const useCardActions = ({
  images,
  currentPage,
}: UseCardActionsProps) => {
  const {
    onReorder,
    onClear,
    onAdd,
    onAddBackToSlots,
    onRemoveBackFromSlots,
    onFlipSlots,
    images: allImages,
    slots,
  } = useContext(ImagesContext);
  const { cardsPerPage, imageMatrix } = usePreviewData();
  const { onSelectAllImages } = useContext(ImageSelectionContext);
  const settings = useSettingsStore((s) => s.settings);
  const queryClient = useQueryClient();
  const { upscaleImage } = useUpscaleImage();

  const trackedImageKeys = useMemo(
    () =>
      new Set(
        images.map((image) => JSON.stringify(getQueryKeyForImage(image))),
      ),
    [images],
  );
  const trackedImageKeysRef = useRef(trackedImageKeys);

  useEffect(() => {
    trackedImageKeysRef.current = trackedImageKeys;
  }, [trackedImageKeys]);

  const subscribeToImageCache = useCallback(
    (onStoreChange: () => void) =>
      queryClient.getQueryCache().subscribe((event) => {
        if (!getIsDownloadableImageCacheEvent(event) || !event.query) {
          return;
        }

        const queryKey = JSON.stringify(event.query.queryKey);
        if (trackedImageKeysRef.current.has(queryKey)) {
          onStoreChange();
        }
      }),
    [queryClient],
  );

  const [, setCacheVersion] = useState(0);

  useEffect(
    () =>
      subscribeToImageCache(() => setCacheVersion((version) => version + 1)),
    [subscribeToImageCache],
  );

  const states = getCardActionStates(images, queryClient);

  const { isDownloading, downloadZip } = useDownloadZip();

  // A slot's id is its front image's uuid, so the selection (which only ever
  // contains fronts) maps straight onto the slots holding the paired backs.
  const pairedBackCount = images.filter(
    (image) => slots.get(image.uuid)?.back,
  ).length;

  /** Cache lookup for a single image; null when it never finished loading. */
  const getEntryData = (image: Image) => {
    const queryData = queryClient.getQueryData<ImageQueryData>(
      getQueryKeyForImage(image),
    );
    if (!queryData) return null;
    return {
      name: generateDownloadName(
        getIsLocalImage(image) ? image.file.name : image.name,
        image.uuid,
        queryData.mimeType,
      ),
      mimeType: queryData.mimeType,
      image: queryData.data,
    };
  };

  const downloadImages = (options?: { includeBacks?: boolean }) => {
    // Without backs the zip is flat; with backs the files are structured into
    // fronts/ and backs/ folders so pairs stay obvious.
    if (!options?.includeBacks) {
      downloadZip(
        images.flatMap((image) => {
          const entry = getEntryData(image);
          return entry ? [{ name: entry.name, image: entry.image }] : [];
        }),
      );
      return;
    }

    downloadZip(
      images.flatMap((frontImage) => {
        const front = getEntryData(frontImage);
        if (!front) return [];

        const frontEntry = {
          name: `fronts/${front.name}`,
          image: front.image,
        };

        const backImage = slots.get(frontImage.uuid)?.back;
        if (!backImage) return [frontEntry];

        const back = getEntryData(backImage);
        if (!back) return [frontEntry];

        // Name the back after the front's uuid to keep the pairing obvious.
        const backEntry = {
          name: `backs/${frontImage.uuid}${getExtensionFromMimeType(back.mimeType)}`,
          image: back.image,
        };

        return [frontEntry, backEntry];
      }),
    );
  };

  const remove = () => {
    onClear(images.map((image) => image.uuid));
  };

  const setBack = (
    data: LocalImageData | GoogleImageData | ScryfallImageData,
  ) => {
    onAddBackToSlots(
      images.map((image) => image.uuid),
      data,
    );
  };

  const removeBacks = () => {
    onRemoveBackFromSlots(images.map((image) => image.uuid));
  };

  const flip = () => {
    onFlipSlots(images.map((image) => image.uuid));
  };

  const addMore = (count: number) => {
    // Process from last to first so each insertion doesn't shift the
    // indices of cards earlier in the list that haven't been processed yet.
    const sorted = [...images].sort(
      (a, b) => allImages.indexOf(b) - allImages.indexOf(a),
    );
    for (const image of sorted) {
      onAdd(
        Array.from({ length: count }, () => image),
        allImages.indexOf(image) + 1,
      );
    }
  };

  /**
   * A card's image couldn't be rebuilt: its blob can't be read or decoded any
   * more (a picked file that changed on disk, a stored blob the browser lost)
   * or is too big for a canvas. Keep the image it had, so it doesn't stay
   * stuck processing.
   */
  const keepImage = (
    image: Image,
    queryData: ImageQueryData,
    error: unknown,
  ) => {
    queryClient.setQueryData<ImageQueryData>(
      getQueryKeyForImage(image),
      () => ({ ...queryData, isProcessing: false }),
    );
    console.error(`Couldn't rebuild the image for ${image.uuid}`, error);
  };

  /** Tells the user how many cards an action left as they were. */
  const warnIfFailed = (action: string) => (results: boolean[]) => {
    const failed = results.filter((ok) => !ok).length;
    if (failed === 0) return;
    toaster.create({
      type: "error",
      title: `Couldn't ${action} ${formatCount(failed, "card")}`,
      description:
        "Their images couldn't be read, or were too large to process. Try again, or remove those cards and add their images again.",
    });
  };

  const addBleed = () => {
    void Promise.all(
      images.map(async (image) => {
        const queryData = queryClient.getQueryData<ImageQueryData>(
          getQueryKeyForImage(image),
        );
        if (queryData && hasOriginal(queryData) && !queryData.hasBleed) {
          queryClient.setQueryData<ImageQueryData>(
            getQueryKeyForImage(image),
            () => ({ ...queryData, isProcessing: true }),
          );
          try {
            const base = queryData.upscaledOriginal ?? queryData.original;
            const data = await renderCardImage(
              base,
              queryData.mimeType,
              Number(settings.cardWidth),
              Number(settings.cardHeight),
              { hasBleed: true, hasDarkenedEdges: queryData.hasDarkenedEdges },
            );
            queryClient.setQueryData<ImageQueryData>(
              getQueryKeyForImage(image),
              () => ({ ...queryData, data, hasBleed: true }),
            );
          } catch (error) {
            keepImage(image, queryData, error);
            return false;
          }
        }
        return true;
      }),
    ).then(warnIfFailed("add bleed to"));
  };

  const removeBleed = () => {
    void Promise.all(
      images.map(async (image) => {
        const queryData = queryClient.getQueryData<ImageQueryData>(
          getQueryKeyForImage(image),
        );
        if (queryData && hasOriginal(queryData) && queryData.hasBleed) {
          queryClient.setQueryData<ImageQueryData>(
            getQueryKeyForImage(image),
            () => ({ ...queryData, isProcessing: true }),
          );
          try {
            const base = queryData.upscaledOriginal ?? queryData.original;
            const data = await renderCardImage(
              base,
              queryData.mimeType,
              Number(settings.cardWidth),
              Number(settings.cardHeight),
              { hasBleed: false, hasDarkenedEdges: queryData.hasDarkenedEdges },
            );
            queryClient.setQueryData<ImageQueryData>(
              getQueryKeyForImage(image),
              () => ({ ...queryData, data, hasBleed: false }),
            );
          } catch (error) {
            keepImage(image, queryData, error);
            return false;
          }
        }
        return true;
      }),
    ).then(warnIfFailed("remove bleed from"));
  };

  const setEdgeDarkening = (hasDarkenedEdges: boolean) => {
    void Promise.all(
      images.map(async (image) => {
        const queryData = queryClient.getQueryData<ImageQueryData>(
          getQueryKeyForImage(image),
        );
        if (
          queryData &&
          hasOriginal(queryData) &&
          Boolean(queryData.hasDarkenedEdges) !== hasDarkenedEdges
        ) {
          queryClient.setQueryData<ImageQueryData>(
            getQueryKeyForImage(image),
            () => ({ ...queryData, isProcessing: true }),
          );
          try {
            const base = queryData.upscaledOriginal ?? queryData.original;
            const data = await renderCardImage(
              base,
              queryData.mimeType,
              Number(settings.cardWidth),
              Number(settings.cardHeight),
              { hasBleed: queryData.hasBleed, hasDarkenedEdges },
            );
            queryClient.setQueryData<ImageQueryData>(
              getQueryKeyForImage(image),
              () => ({ ...queryData, data, hasDarkenedEdges }),
            );
          } catch (error) {
            keepImage(image, queryData, error);
            return false;
          }
        }
        return true;
      }),
    ).then(
      warnIfFailed(
        hasDarkenedEdges ? "darken the edges of" : "undo edge darkening on",
      ),
    );
  };

  const darkenEdges = () => setEdgeDarkening(true);

  const removeEdgeDarkening = () => setEdgeDarkening(false);

  const upscale = (method: UpscaleMethod) => {
    const total = images.length;
    let completed = 0;

    const toastId = toaster.create({
      type: "loading",
      closable: false,
      duration: Infinity,
      title: "Upscaling images",
      description: "Processing selected images...",
      meta: { progress: completed, totalProgressAmount: total },
    });

    const updateProgress = () => {
      toaster.update(toastId, {
        meta: { progress: completed, totalProgressAmount: total },
      });
    };

    void Promise.all(
      images.map(async (image) => {
        const queryData = queryClient.getQueryData<ImageQueryData>(
          getQueryKeyForImage(image),
        );
        if (queryData && hasOriginal(queryData) && !queryData.isUpscaled) {
          queryClient.setQueryData<ImageQueryData>(
            getQueryKeyForImage(image),
            () => ({ ...queryData, isProcessing: true }),
          );
          try {
            const upscaledOriginal = await upscaleImage(
              queryData.original,
              method,
            );
            const data = await renderCardImage(
              upscaledOriginal,
              queryData.mimeType,
              Number(settings.cardWidth),
              Number(settings.cardHeight),
              queryData,
            );
            queryClient.setQueryData<ImageQueryData>(
              getQueryKeyForImage(image),
              () => ({
                ...queryData,
                data,
                upscaledOriginal,
                isUpscaled: true,
                upscaleMethod: method,
              }),
            );
          } catch (error) {
            // On error, clear isProcessing so UI doesn't stay stuck; keep original data
            queryClient.setQueryData<ImageQueryData>(
              getQueryKeyForImage(image),
              () => ({ ...queryData }),
            );
            console.error("Upscale failed for image", image.uuid, error);
          } finally {
            completed += 1;
            updateProgress();
          }
        } else {
          // Nothing to do for this image; count it as completed
          completed += 1;
          updateProgress();
        }
      }),
    ).then(() => {
      // Show 100% and remove toast after short delay
      toaster.update(toastId, {
        meta: { progress: total, totalProgressAmount: total },
      });
      setTimeout(() => toaster.remove(toastId), 1000);
    });
  };

  const removeUpscale = () => {
    void Promise.all(
      images.map(async (image) => {
        const queryData = queryClient.getQueryData<ImageQueryData>(
          getQueryKeyForImage(image),
        );
        if (queryData && hasOriginal(queryData) && queryData.isUpscaled) {
          queryClient.setQueryData<ImageQueryData>(
            getQueryKeyForImage(image),
            () => ({ ...queryData, isProcessing: true }),
          );
          try {
            const data = await renderCardImage(
              queryData.original,
              queryData.mimeType,
              Number(settings.cardWidth),
              Number(settings.cardHeight),
              queryData,
            );
            queryClient.setQueryData<ImageQueryData>(
              getQueryKeyForImage(image),
              () => ({
                ...queryData,
                data,
                upscaledOriginal: undefined,
                isUpscaled: false,
                upscaleMethod: undefined,
              }),
            );
          } catch (error) {
            keepImage(image, queryData, error);
            return false;
          }
        }
        return true;
      }),
    ).then(warnIfFailed("remove upscaling from"));
  };

  const revertToOriginal = () => {
    images.forEach((image) => {
      queryClient.setQueryData<ImageQueryData>(
        getQueryKeyForImage(image),
        (old) => {
          if (!old || !hasOriginal(old)) return old;
          return {
            ...old,
            data: old.original,
            upscaledOriginal: undefined,
            isUpscaled: false,
            upscaleMethod: undefined,
            hasBleed: false,
            hasDarkenedEdges: false,
          };
        },
      );
    });
  };

  const canMoveToNextPage = currentPage === imageMatrix.length;

  const canMoveToPreviousPage = currentPage === 1;

  const moveToPage = (page: number) => {
    const newIndex =
      page > currentPage
        ? (page - 1) * cardsPerPage
        : page * cardsPerPage - 1 - Math.min(cardsPerPage, images.length - 1);
    onReorder(images, Math.max(0, newIndex));
    onSelectAllImages(false);
  };

  const moveToNextPage = () => moveToPage(currentPage + 1);

  const moveToPreviousPage = () => moveToPage(currentPage - 1);

  return {
    remove,
    setBack,
    removeBacks,
    flip,
    addMore,
    canAddBleed: states.canAddBleed,
    addBleed,
    canRemoveBleed: states.canRemoveBleed,
    removeBleed,
    canUpscale: states.canUpscale,
    upscale,
    canRemoveUpscale: states.canRemoveUpscale,
    removeUpscale,
    canDarkenEdges: states.canDarkenEdges,
    darkenEdges,
    canRemoveEdgeDarkening: states.canRemoveEdgeDarkening,
    removeEdgeDarkening,
    canRevertToOriginal: states.canRevertToOriginal,
    revertToOriginal,
    canMoveToNextPage,
    canMoveToPreviousPage,
    moveToPage,
    moveToNextPage,
    moveToPreviousPage,
    isDownloading,
    downloadImages,
    pairedBackCount,
  };
};
