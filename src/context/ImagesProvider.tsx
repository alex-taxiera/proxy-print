import { useQueryClient } from "@tanstack/react-query";
import { nanoid } from "nanoid";
import { ComponentProps, useEffect, useMemo, useState } from "react";

import { toaster } from "@/components/ui/toaster";

import {
  confirmDiscardChanges,
  guardWindowClose,
  IS_DESKTOP,
} from "@/desktop/window";
import { isEditableImage, setImageMargin } from "@/queries/image-margin";
import {
  ImageQueryData,
  getImageSignature,
  getIsImageCacheEvent,
  getQueryDataForImage,
  getQueryKeyForImageData,
} from "@/queries/images";
import { useSettingsStore } from "@/store/settingsStore";
import {
  hydrateImageQueryData,
  persistImageQueryData,
  removeImageQueryData,
} from "@/utils/imageQueryCache";

import { useImageDownloadManager } from "./ImageDownloadManager";
import {
  AddImagesOptions,
  CardSlot,
  DownloadableImage,
  FailedImage,
  getFronts,
  getSortedSlots,
  getIsGoogleImage,
  GoogleImageData,
  Image,
  ImageData,
  ImagesContext,
  LocalImage,
  LocalImageData,
  ScryfallImageData,
  SlotInputData,
} from "./ImagesContext";
import { getIsLocalImage } from "./ImagesContext";

const normalizeSlots = (slots: CardSlot[]) => {
  return slots.map((slot, index) => ({ ...slot, position: index }));
};

const toSlotMap = (slots: CardSlot[]) => {
  return new Map(slots.map((slot) => [slot.id, slot]));
};

export const ImagesProvider = (
  props: Omit<ComponentProps<typeof ImagesContext.Provider>, "value">,
) => {
  const queryClient = useQueryClient();
  const settings = useSettingsStore((s) => s.settings);

  const googleDownloadManager = useImageDownloadManager();
  const scryfallDownloadManager = useImageDownloadManager({
    maxInflight: Infinity,
    upscaleMethod:
      settings.upscaleMethod === "none" ? undefined : settings.upscaleMethod,
    cardWidth: Number(settings.cardWidth),
    cardHeight: Number(settings.cardHeight),
  });
  const localDownloadManager = useImageDownloadManager({
    maxInflight: Infinity,
    trackProgress: false,
  });

  const defaultCardBack = useSettingsStore((s) => s.defaultCardBack);
  const storeProjects = useSettingsStore((s) => s.projects);
  const activeProjectName = useSettingsStore((s) => s.activeProjectName);
  const storeSaveProject = useSettingsStore((s) => s.saveProject);
  const storeDeleteProject = useSettingsStore((s) => s.deleteProject);
  const storeSetActiveProjectName = useSettingsStore(
    (s) => s.setActiveProjectName,
  );
  const [slots, setSlots] = useState<Map<string, CardSlot>>(new Map());
  const [imagesWithError, setImagesWithError] = useState<FailedImage[]>([]);
  const [isRendering, setIsRendering] = useState(false);
  const [cacheVersion, setCacheVersion] = useState(0);
  const [savedSignatures, setSavedSignatures] = useState<Map<string, string>>(
    new Map(),
  );
  const [isLoadingProject, setIsLoadingProject] = useState(false);

  const sortedSlots = getSortedSlots(slots);
  const images = getFronts(slots);

  const onError = (image: FailedImage) => {
    const uuid = image.uuid;
    setSlots((old) => {
      const next = getSortedSlots(old)
        .filter((slot) => slot.id !== uuid)
        .map((slot, index) => ({ ...slot, position: index }));
      return toSlotMap(next);
    });
    setImagesWithError((old) => {
      const existingError = old.find((image) => image.uuid === uuid);
      if (existingError) {
        return old;
      }

      return old.concat(image);
    });
  };

  const onClearErrors = () => {
    setImagesWithError([]);
  };

  const onRemove = (uuid: string) => {
    googleDownloadManager.remove(uuid);
    scryfallDownloadManager.remove(uuid);
    localDownloadManager.remove(uuid);
    setSlots((old) => {
      const next = getSortedSlots(old)
        .filter((slot) => slot.id !== uuid)
        .map((slot, index) => ({ ...slot, position: index }));
      return toSlotMap(next);
    });
  };

  const onClear = (uuids?: string[]) => {
    if (uuids) {
      setSlots((old) => {
        const toRemove = new Set(uuids);
        const next = getSortedSlots(old)
          .filter((slot) => !toRemove.has(slot.id))
          .map((slot, index) => ({ ...slot, position: index }));
        return toSlotMap(next);
      });
      for (const uuid of uuids) {
        googleDownloadManager.remove(uuid);
        scryfallDownloadManager.remove(uuid);
        localDownloadManager.remove(uuid);
      }
    } else {
      googleDownloadManager.removeAll();
      scryfallDownloadManager.removeAll();
      localDownloadManager.removeAll();
      onClearErrors();
      setSlots(new Map());
    }
  };

  const downloadImage = async (
    image: DownloadableImage,
    options?: AddImagesOptions,
  ) => {
    const isGoogleImage = getIsGoogleImage(image);
    const queryData = getQueryDataForImage(image, settings);
    try {
      if (isGoogleImage) {
        await googleDownloadManager.add({ uuid: image.uuid, queryData });
      } else {
        await scryfallDownloadManager.add({
          uuid: image.uuid,
          queryData,
          upscaleCached: options?.upscaleCached,
        });
      }
    } catch {
      onError(image);
    }
  };

  const loadLocalImage = async (image: LocalImage) => {
    const queryData = getQueryDataForImage(image, settings);
    try {
      await localDownloadManager.add({
        uuid: image.uuid,
        queryData,
      });
    } catch (error) {
      // A file the browser can't decode (or one whose stored copy is gone)
      // is reported like a failed download rather than escaping unhandled.
      console.error("Couldn't load local image", image.file.name, error);
      onError(image);
    }
  };

  // When defaultCardBack changes to a local file, load it into the query cache
  // so the preview grid can display it without waiting for onAddSlots.
  useEffect(() => {
    if (!defaultCardBack || !("file" in defaultCardBack)) return;
    const cbImage = {
      ...defaultCardBack,
      uuid: "default-card-back",
    } as LocalImage;
    const queryData = getQueryDataForImage(
      cbImage,
      useSettingsStore.getState().settings,
    );
    localDownloadManager
      .add({ uuid: cbImage.uuid, queryData })
      .catch((error: unknown) => {
        console.error("Couldn't load the card back", cbImage.file.name, error);
        onError(cbImage);
      });
    // localDownloadManager and onError are intentionally omitted — add() always
    // uses the same stable internal refs, and onError only calls state setters,
    // so any render's closure behaves the same.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultCardBack]);

  // Loading a preset can bring a different margin for a card back whose image
  // is already in the cache, which only reads it when it first loads.
  useEffect(() => {
    if (!defaultCardBack || "id" in defaultCardBack) return;
    const { margin } = defaultCardBack;
    const queryKey = getQueryKeyForImageData(defaultCardBack);
    const cached = queryClient.getQueryData<ImageQueryData>(queryKey);
    if (
      margin === undefined ||
      !isEditableImage(cached) ||
      (cached.margin ?? "auto") === margin
    ) {
      return;
    }
    setImageMargin(queryClient, queryKey, margin).catch((error: unknown) => {
      console.error("Couldn't change the card back's margin", error);
    });
  }, [defaultCardBack, queryClient]);

  const onAddSlots = (
    data: SlotInputData[],
    index?: number,
    options?: AddImagesOptions,
  ): string[] => {
    // Pre-generate all slot objects (pure, no side effects).
    const newSlots: CardSlot[] = data.map((item) => {
      const slotId = nanoid();
      const front = item.front ? { ...item.front, uuid: slotId } : null;
      const back = item.back ? { ...item.back, uuid: `${slotId}:back` } : null;
      return { id: slotId, front, back, position: 0 } satisfies CardSlot;
    });

    // Trigger all downloads OUTSIDE the state updater. React may invoke state
    // updater functions more than once (StrictMode / Concurrent features), so
    // side effects must never live inside them.
    const currentCardBack = useSettingsStore.getState().defaultCardBack;
    if (currentCardBack && newSlots.length > 0) {
      const cbImage = {
        ...currentCardBack,
        uuid: "default-card-back",
      };
      if (getIsLocalImage(cbImage)) void loadLocalImage(cbImage);
      else void downloadImage(cbImage);
    }
    for (const slot of newSlots) {
      if (slot.front) {
        if ("file" in slot.front) void loadLocalImage(slot.front);
        else void downloadImage(slot.front, options);
      }
      if (slot.back) {
        if ("file" in slot.back) void loadLocalImage(slot.back);
        else void downloadImage(slot.back, options);
      }
    }

    // Pure state update — no side effects.
    setSlots((old) => {
      const oldSlots = getSortedSlots(old);
      if (index === undefined) {
        return toSlotMap(normalizeSlots(oldSlots.concat(newSlots)));
      }
      const insertAt = Math.max(0, Math.min(index, oldSlots.length));
      const updated = oldSlots.toSpliced(insertAt, 0, ...newSlots);
      return toSlotMap(normalizeSlots(updated));
    });

    return newSlots.map((slot) => slot.id);
  };

  const onAdd = (
    data: (LocalImageData | GoogleImageData | ScryfallImageData)[],
    index?: number,
    options?: AddImagesOptions,
  ) => {
    onAddSlots(
      data.map((item) => ({
        front: item,
        back: null,
      })),
      index,
      options,
    );
  };

  const onAddBack = (
    slotId: string,
    data: LocalImageData | GoogleImageData | ScryfallImageData,
  ) => {
    // Trigger the download outside the state updater to avoid side effects
    // inside a potentially re-invoked updater function.
    const backUuid = `${slotId}:back`;
    const back: Image = { ...data, uuid: backUuid };
    if ("file" in back) {
      void loadLocalImage(back);
    } else {
      void downloadImage(back);
    }

    setSlots((old) => {
      const currentSlot = old.get(slotId);
      if (!currentSlot) {
        return old;
      }
      const next = new Map(old);
      next.set(slotId, { ...currentSlot, back });
      return next;
    });
  };

  const onAddBackToSlots = (
    slotIds: string[],
    data: LocalImageData | GoogleImageData | ScryfallImageData,
  ) => {
    // Trigger downloads outside the state updater to avoid side effects
    // inside a potentially re-invoked updater function.
    const backsBySlotId = new Map<string, Image>();
    for (const slotId of slotIds) {
      const back: Image = { ...data, uuid: `${slotId}:back` };
      backsBySlotId.set(slotId, back);
      if ("file" in back) {
        void loadLocalImage(back);
      } else {
        void downloadImage(back);
      }
    }

    setSlots((old) => {
      const next = new Map(old);
      for (const [slotId, back] of backsBySlotId) {
        const currentSlot = next.get(slotId);
        if (!currentSlot) continue;
        next.set(slotId, { ...currentSlot, back });
      }
      return next;
    });
  };

  /** Drops queued downloads for an image that another one replaced. */
  const cancelReplacedDownloads = (uuid: string) => {
    googleDownloadManager.remove(uuid);
    scryfallDownloadManager.remove(uuid);
    localDownloadManager.remove(uuid);
  };

  const onReplaceScryfallPrinting = async (
    slotIds: string[],
    data: { front: ScryfallImageData; back: ScryfallImageData | null },
  ) => {
    if (!slotIds.some((slotId) => slots.has(slotId))) {
      throw new Error("That card is no longer in the project.");
    }

    // Images are cached by URL, so one download serves every slot.
    const faces = data.back ? [data.front, data.back] : [data.front];
    await Promise.all(
      faces.map((face) => {
        const uuid = nanoid();
        return scryfallDownloadManager.add({
          uuid,
          queryData: getQueryDataForImage({ ...face, uuid }, settings),
        });
      }),
    );

    for (const slotId of slotIds) {
      cancelReplacedDownloads(slotId);
      if (data.back) cancelReplacedDownloads(`${slotId}:back`);
    }

    setSlots((old) => {
      const next = new Map(old);
      for (const slotId of slotIds) {
        const slot = next.get(slotId);
        if (!slot) continue;
        // Keeping the uuid keeps the card's place, selection and menu state.
        next.set(slotId, {
          ...slot,
          front: { ...data.front, uuid: slotId },
          back: data.back
            ? { ...data.back, uuid: `${slotId}:back` }
            : slot.back,
        });
      }
      return next;
    });
  };

  const onReplaceWithMpcFillImage = async (
    slotIds: string[],
    face: "front" | "back",
    data: GoogleImageData,
  ) => {
    if (!slotIds.some((slotId) => slots.has(slotId))) {
      throw new Error("That card is no longer in the project.");
    }

    // Images are cached by id, so one download serves every slot.
    const downloadUuid = nanoid();
    await googleDownloadManager.add({
      uuid: downloadUuid,
      queryData: getQueryDataForImage(
        { ...data, uuid: downloadUuid },
        settings,
      ),
    });

    const getFaceUuid = (slotId: string) =>
      face === "front" ? slotId : `${slotId}:back`;
    for (const slotId of slotIds) {
      cancelReplacedDownloads(getFaceUuid(slotId));
    }

    setSlots((old) => {
      const next = new Map(old);
      for (const slotId of slotIds) {
        const slot = next.get(slotId);
        if (!slot) continue;
        next.set(slotId, {
          ...slot,
          [face]: { ...data, uuid: getFaceUuid(slotId) },
        });
      }
      return next;
    });
  };

  const onRemoveBack = (slotId: string) => {
    setSlots((old) => {
      const currentSlot = old.get(slotId);
      if (!currentSlot?.back) {
        return old;
      }

      googleDownloadManager.remove(currentSlot.back.uuid);
      scryfallDownloadManager.remove(currentSlot.back.uuid);
      localDownloadManager.remove(currentSlot.back.uuid);

      const next = new Map(old);
      next.set(slotId, {
        ...currentSlot,
        back: null,
      });
      return next;
    });
  };

  const onRemoveBackFromSlots = (slotIds: string[]) => {
    setSlots((old) => {
      const next = new Map(old);
      for (const slotId of slotIds) {
        const currentSlot = next.get(slotId);
        if (!currentSlot?.back) continue;

        googleDownloadManager.remove(currentSlot.back.uuid);
        scryfallDownloadManager.remove(currentSlot.back.uuid);
        localDownloadManager.remove(currentSlot.back.uuid);

        next.set(slotId, { ...currentSlot, back: null });
      }
      return next;
    });
  };

  const onFlipSlots = (slotIds: string[]) => {
    setSlots((old) => {
      const next = new Map(old);
      for (const slotId of slotIds) {
        const slot = next.get(slotId);
        if (!slot?.front || !slot.back) continue;
        const { uuid: frontUuid, ...frontData } = slot.front;
        const { uuid: backUuid, ...backData } = slot.back;
        next.set(slotId, {
          ...slot,
          front: { ...backData, uuid: frontUuid },
          back: { ...frontData, uuid: backUuid },
        });
      }
      return next;
    });
  };

  const onInsertEmptySlot = (position: number) => {
    setSlots((old) => {
      const oldSlots = getSortedSlots(old);
      const newSlot: CardSlot = {
        id: nanoid(),
        front: null,
        back: null,
        position: 0,
      };

      const insertAt = Math.max(0, Math.min(position, oldSlots.length));
      const updated = oldSlots.toSpliced(insertAt, 0, newSlot);
      return toSlotMap(normalizeSlots(updated));
    });
  };

  const onReorderSlots = (slotIds: string[], newPosition: number) => {
    setSlots((old) => {
      const sorted = getSortedSlots(old);
      const idsToMove = new Set(slotIds);
      const moved = sorted.filter((slot) => idsToMove.has(slot.id));

      if (
        moved.length === 0 ||
        newPosition < 0 ||
        newPosition >= sorted.length
      ) {
        return old;
      }

      const remaining = sorted.filter((slot) => !idsToMove.has(slot.id));
      const insertAt = Math.max(0, Math.min(newPosition, remaining.length));
      const updated = remaining.toSpliced(insertAt, 0, ...moved);
      return toSlotMap(normalizeSlots(updated));
    });
  };

  const onReorder = (imagesToMove: Image[], newIndex: number) => {
    onReorderSlots(
      imagesToMove.map((image) => image.uuid),
      newIndex,
    );
  };

  const onMoveSlotToAbsoluteIndex = (
    slotIds: string[],
    targetAbsoluteIndex: number,
  ) => {
    setSlots((old) => {
      const sorted = getSortedSlots(old);
      const idsToMove = new Set(slotIds);
      const moved = sorted.filter((slot) => idsToMove.has(slot.id));

      if (moved.length === 0 || targetAbsoluteIndex < 0) return old;

      const remaining = sorted.filter((slot) => !idsToMove.has(slot.id));
      // How many empty filler slots we need to insert before the moved slots
      const gapCount = Math.max(0, targetAbsoluteIndex - remaining.length);
      const insertAt = targetAbsoluteIndex - gapCount;
      const emptySlots: CardSlot[] = Array.from({ length: gapCount }, () => ({
        id: nanoid(),
        front: null,
        back: null,
        position: 0,
      }));
      const updated = [
        ...remaining.slice(0, insertAt),
        ...emptySlots,
        ...moved,
        ...remaining.slice(insertAt),
      ];
      return toSlotMap(normalizeSlots(updated));
    });
  };

  useEffect(() => {
    return queryClient.getQueryCache().subscribe((event) => {
      if (getIsImageCacheEvent(event)) {
        setCacheVersion((v) => v + 1);
      }
    });
  }, [queryClient]);

  const imageKey = (img: ImageData | null): string => {
    if (!img) return "";
    if ("id" in img) return `g:${img.id}`;
    if ("uri" in img) return `s:${img.uri}`;
    return `l:${img.hash}`;
  };

  const isProjectDirty = useMemo(() => {
    const current = getSortedSlots(slots);
    if (current.length === 0 && !activeProjectName) return false;
    if (!activeProjectName) return current.length > 0;
    const saved = storeProjects[activeProjectName];
    if (!saved) return false;
    if (current.length !== saved.slots.length) return true;
    return current.some((slot, i) => {
      const s = saved.slots[i];
      if (
        imageKey(slot.front) !== imageKey(s.front) ||
        imageKey(slot.back) !== imageKey(s.back)
      )
        return true;
      for (const img of [slot.front, slot.back]) {
        if (!img) continue;
        const qk = JSON.stringify(getQueryKeyForImageData(img));
        const signature = savedSignatures.get(qk);
        if (signature === undefined) continue;
        const cached = queryClient.getQueryData<ImageQueryData>(
          getQueryKeyForImageData(img),
        );
        if (!cached || getImageSignature(cached) !== signature) return true;
      }
      return false;
    });
    // imageKey is a stable inline function — safe to omit from deps
    // cacheVersion is an intentional trigger: queryClient.getQueryData() reads
    // live cache data that changes without touching React state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    slots,
    activeProjectName,
    storeProjects,
    cacheVersion,
    savedSignatures,
    queryClient,
  ]);

  useEffect(() => {
    if (!isProjectDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isProjectDirty]);

  // The desktop window doesn't show the browser's "leave site?" prompt, so
  // ask before it closes instead.
  useEffect(() => {
    if (!IS_DESKTOP || !isProjectDirty) return;
    let current = true;
    let stop: (() => void) | undefined;
    guardWindowClose(confirmDiscardChanges).then(
      (unlisten) => {
        if (current) stop = unlisten;
        else unlisten();
      },
      (error: unknown) => {
        console.error("Couldn't guard the window against closing", error);
      },
    );
    return () => {
      current = false;
      stop?.();
    };
  }, [isProjectDirty]);

  const saveProject = async (name: string) => {
    const currentSlots = getSortedSlots(slots);
    const projectSlots: SlotInputData[] = currentSlots.map((slot) => ({
      front: slot.front,
      back: slot.back,
    }));
    const signatures = new Map<string, string>();
    try {
      for (const slot of currentSlots) {
        for (const image of [slot.front, slot.back]) {
          if (!image) continue;
          const queryKey = getQueryKeyForImageData(image);
          const cached = queryClient.getQueryData<ImageQueryData>(queryKey);
          if (cached) {
            await persistImageQueryData(queryKey, cached);
            signatures.set(JSON.stringify(queryKey), getImageSignature(cached));
          }
        }
      }
    } catch (error) {
      // IndexedDB refuses writes when the disk or the site's quota is full,
      // or when the browser has lost its blob files.
      console.error("Couldn't store the project's images", error);
      toaster.create({
        type: "error",
        title: "Couldn't save the project",
        description:
          "Your browser refused to store its images. Free up disk space or remove other saved projects, then try again.",
      });
      return;
    }
    setSavedSignatures(signatures);
    storeSaveProject(name, projectSlots);
  };

  const loadProject = async (name: string) => {
    const project = storeProjects[name];
    if (!project) return;
    setIsLoadingProject(true);
    try {
      const images = project.slots
        .flatMap((slot) => [slot.front, slot.back])
        .filter((image): image is NonNullable<typeof image> => image !== null);
      const results = await Promise.all(
        images.map(async (image) => {
          const queryKey = getQueryKeyForImageData(image);
          const cached = await hydrateImageQueryData(queryKey);
          return cached ? { queryKey, cached } : null;
        }),
      );
      const signatures = new Map<string, string>();
      for (const result of results) {
        if (!result) continue;
        queryClient.setQueryData(result.queryKey, result.cached);
        signatures.set(
          JSON.stringify(result.queryKey),
          getImageSignature(result.cached),
        );
      }
      setSavedSignatures(signatures);
      onClear();
      onAddSlots(project.slots);
      storeSetActiveProjectName(name);
    } catch (error) {
      console.error("Couldn't load the project", error);
      toaster.create({
        type: "error",
        title: "Couldn't load the project",
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setIsLoadingProject(false);
    }
  };

  const deleteProject = (name: string) => {
    const project = storeProjects[name];
    if (project) {
      const remainingKeys = new Set(
        Object.entries(storeProjects)
          .filter(([k]) => k !== name)
          .flatMap(([, p]) =>
            p.slots.flatMap((s) =>
              [s.front, s.back]
                .filter(Boolean)
                .map((img) => JSON.stringify(getQueryKeyForImageData(img!))),
            ),
          ),
      );
      for (const slot of project.slots) {
        for (const image of [slot.front, slot.back]) {
          if (!image) continue;
          const qk = getQueryKeyForImageData(image);
          if (!remainingKeys.has(JSON.stringify(qk))) {
            void removeImageQueryData(qk);
          }
        }
      }
    }
    storeDeleteProject(name);
  };

  const contextValue = {
    slots,
    sortedSlots,
    images,
    imagesWithError,
    onClear,
    onRemove,
    onAdd,
    onAddSlots,
    onAddBack,
    onAddBackToSlots,
    onReplaceScryfallPrinting,
    onReplaceWithMpcFillImage,
    onRemoveBack,
    onRemoveBackFromSlots,
    onFlipSlots,
    onInsertEmptySlot,
    onError,
    onClearErrors,
    isRendering,
    setIsRendering,
    onReorderSlots,
    onReorder,
    onMoveSlotToAbsoluteIndex,
    projects: storeProjects,
    activeProjectName,
    isProjectDirty,
    isLoadingProject,
    saveProject,
    loadProject,
    deleteProject,
  };

  return <ImagesContext.Provider {...props} value={contextValue} />;
};
