import { Button, List, Text, VStack } from "@chakra-ui/react";
import * as Sentry from "@sentry/react";
import { useQueryClient } from "@tanstack/react-query";
import { useContext, useEffect, useState } from "react";

import {
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogRoot,
  DialogTitle,
} from "@/components/ui/dialog";
import { toaster } from "@/components/ui/toaster";

import { ImagesContext, LocalImageData } from "@/context/ImagesContext";
import { cardSizeLabel } from "@/context/SettingsContext";
import {
  CardAnvilPrintRequest,
  onCardAnvilPrint,
  pendingCardAnvilPrints,
  readCardAnvilPrintImage,
  resolveCardAnvilPrints,
} from "@/desktop/cardanvil-print";
import { getQueryKeyForImageData, LocalImageQueryData } from "@/queries/images";
import { useSettingsStore } from "@/store/settingsStore";
import {
  cardAnvilPrintFileName,
  cardSizeChange,
  expandCardAnvilPrintSlots,
} from "@/utils/cardanvil-print";
import { createFileHash } from "@/utils/create-file-hash";
import { persistImageQueryData } from "@/utils/imageQueryCache";
import { formatDimensions } from "@/utils/length-units";
import { formatCount } from "@/utils/pluralize";
import { resolveNameCollisions } from "@/utils/transfer/resolve-name-collisions";

/** The project name to suggest for a request. */
const projectTitle = (request: CardAnvilPrintRequest) =>
  request.title ?? `From ${request.source.app}`;

/**
 * Offers each print job Card Anvil hands over as a new project, one at a
 * time, oldest first. Opening it replaces the cards in the preview, as
 * loading a project does. Either way the job is resolved and its copies of
 * the images deleted. Desktop only.
 */
export const CardAnvilPrintDialog = () => {
  const queryClient = useQueryClient();
  const { onClear, onAddSlots, isProjectDirty } = useContext(ImagesContext);
  const projects = useSettingsStore((s) => s.projects);
  const cardWidth = useSettingsStore((s) => s.settings.cardWidth);
  const cardHeight = useSettingsStore((s) => s.settings.cardHeight);
  const unit = useSettingsStore((s) => s.settings.unit);
  const setSettings = useSettingsStore((s) => s.setSettings);
  const importProjects = useSettingsStore((s) => s.importProjects);
  const setActiveProjectName = useSettingsStore((s) => s.setActiveProjectName);
  const [queue, setQueue] = useState<CardAnvilPrintRequest[]>([]);
  const [isOpening, setIsOpening] = useState(false);

  // Listening first, then asking for what is pending: Rust only emits once
  // it has been asked, so nothing falls between the two.
  useEffect(() => {
    const add = (requests: CardAnvilPrintRequest[]) =>
      setQueue((queued) => [
        ...queued,
        ...requests.filter(
          (request) => !queued.some((known) => known.id === request.id),
        ),
      ]);
    let current = true;
    let stop: (() => void) | undefined;
    onCardAnvilPrint((request) => add([request]))
      .then((unlisten) => {
        if (current) stop = unlisten;
        else unlisten();
        return pendingCardAnvilPrints();
      })
      .then((pending) => {
        if (current) add(pending);
      })
      .catch((error: unknown) => {
        console.error("Couldn't receive print jobs from Card Anvil", error);
      });
    return () => {
      current = false;
      stop?.();
    };
  }, []);

  const request = queue[0];
  if (!request) return null;

  const copies = request.items.reduce((sum, item) => sum + item.quantity, 0);
  const title = projectTitle(request);
  const name =
    resolveNameCollisions(Object.keys(projects), [title], false).get(title) ??
    title;
  const sizeChange = cardSizeChange(request.cardSize, {
    cardWidth,
    cardHeight,
  });

  const finish = async () => {
    setQueue((queued) =>
      queued.filter((queuedRequest) => queuedRequest !== request),
    );
    await resolveCardAnvilPrints([request.id]).catch((error: unknown) => {
      console.error("Couldn't delete a Card Anvil print job", error);
    });
  };

  const handleOpen = () =>
    Sentry.startSpan({ name: "Open Card Anvil print job" }, async () => {
      setIsOpening(true);
      try {
        const images = new Map<string, LocalImageData>();
        for (const item of request.items) {
          for (const face of item.back
            ? (["front", "back"] as const)
            : (["front"] as const)) {
            const image = face === "front" ? item.front : item.back;
            if (!image) continue;
            const bytes = await readCardAnvilPrintImage(
              request.id,
              item.index,
              face,
            );
            const file = new File([bytes], cardAnvilPrintFileName(item, face), {
              type: image.mime,
            });
            const local: LocalImageData = {
              file,
              hash: await createFileHash(file),
            };
            // Card Anvil's cards come with their bleed, so they are cached
            // as they are rather than measured for bleed to add.
            const data: LocalImageQueryData = {
              original: file,
              data: file,
              mimeType: image.mime,
              isUpscaled: false,
              hasBleed: false,
              margin: "yes",
            };
            const queryKey = getQueryKeyForImageData(local);
            queryClient.setQueryData(queryKey, data);
            await persistImageQueryData(queryKey, data);
            images.set(`${item.index}-${face}`, local);
          }
        }
        const slots = expandCardAnvilPrintSlots(
          request.items,
          (item, face) => images.get(`${item.index}-${face}`) ?? null,
        );

        if (sizeChange.kind === "change") {
          setSettings((old) => ({
            ...old,
            cardWidth: sizeChange.cardWidth,
            cardHeight: sizeChange.cardHeight,
          }));
        }
        importProjects({ [name]: { slots } });
        onClear();
        onAddSlots(slots);
        setActiveProjectName(name);
        await finish();
        toaster.create({
          type: "success",
          title: `Opened ${name}`,
          description: `${formatCount(copies, "card")} from ${request.source.app}.`,
        });
      } catch (error) {
        console.error("Couldn't open a Card Anvil print job", error);
        toaster.create({
          type: "error",
          title: `Couldn't open the cards from ${request.source.app}`,
          description: String(error),
        });
      } finally {
        setIsOpening(false);
      }
    });

  return (
    <DialogRoot
      open
      onOpenChange={(details) => {
        if (!details.open && !isOpening) void finish();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cards from {request.source.app}</DialogTitle>
        </DialogHeader>
        <DialogBody asChild>
          <VStack gap="3" alignItems="stretch" marginTop="2">
            <Text fontSize="sm">
              {request.source.app} sent{" "}
              {formatCount(request.items.length, "card")}
              {copies > request.items.length
                ? ` (${formatCount(copies, "copy", "copies")})`
                : ""}{" "}
              to print. They open as a new project, <strong>{name}</strong>.
            </Text>
            {sizeChange.kind === "change" && (
              <Text fontSize="sm" color="fg.muted">
                The card size changes to {sizeChange.named ?? "custom"} (
                {sizeChange.named
                  ? cardSizeLabel(sizeChange.named)
                  : formatDimensions(
                      Number(sizeChange.cardWidth),
                      Number(sizeChange.cardHeight),
                      unit,
                    )}
                ) to match them.
              </Text>
            )}
            {sizeChange.kind === "unsupported" && (
              <Text fontSize="sm" color="orange.fg">
                These cards are{" "}
                {formatDimensions(
                  request.cardSize.widthMm,
                  request.cardSize.heightMm,
                  unit,
                )}
                , which is larger than this app can print. The card size stays
                as it is.
              </Text>
            )}
            {isProjectDirty && (
              <Text fontSize="sm" color="orange.fg">
                The cards in the preview have unsaved changes, which will be
                lost.
              </Text>
            )}
            {request.skipped.length > 0 && (
              <VStack align="start" gap="1">
                <Text fontSize="sm" color="orange.fg">
                  Some images couldn&apos;t be taken:
                </Text>
                <List.Root fontSize="sm" color="fg.muted" paddingLeft="4">
                  {request.skipped.map((skipped) => (
                    <List.Item key={`${skipped.index}-${skipped.face}`}>
                      Card {skipped.index + 1}
                      {skipped.face === "back" ? " (back)" : ""}:{" "}
                      {skipped.reason}
                    </List.Item>
                  ))}
                </List.Root>
              </VStack>
            )}
          </VStack>
        </DialogBody>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={isOpening}
            onClick={() => void finish()}
          >
            Cancel
          </Button>
          <Button
            loading={isOpening}
            disabled={request.items.length === 0}
            onClick={() => void handleOpen()}
          >
            Open project
          </Button>
        </DialogFooter>
      </DialogContent>
    </DialogRoot>
  );
};
