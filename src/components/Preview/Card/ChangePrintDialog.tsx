import { Button, HStack, Spinner, Stack, Text } from "@chakra-ui/react";
import { lazy, Suspense, useContext, useState } from "react";
import { LuArrowLeft, LuArrowRight } from "react-icons/lu";

import { Checkbox } from "@/components/ui/checkbox";
import {
  DialogBody,
  DialogCloseTrigger,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogRoot,
  DialogTitle,
} from "@/components/ui/dialog";
import { SegmentedControl } from "@/components/ui/segmented-control";

import { getIsGoogleImage, ImagesContext } from "@/context/ImagesContext";
import { IS_DESKTOP } from "@/desktop/window";
import { useSettingsStore } from "@/store/settingsStore";
import {
  CardFace,
  getChangePrintCards,
  getChangePrintSteps,
  getCopies,
  getImageName,
  getMpcFillSearchTerm,
  getScryfallSearchName,
} from "@/utils/change-print-queue";
import { ScryfallLanguageFilter } from "@/utils/scryfall-languages";

import type { MpcFillFilters } from "./MpcFillPrintings";
import { ScryfallPrintings } from "./ScryfallPrintings";

// Desktop only, so the website never downloads it.
const MpcFillPrintings = lazy(() =>
  import("./MpcFillPrintings").then((module) => ({
    default: module.MpcFillPrintings,
  })),
);

type PrintSource = "scryfall" | "mpcfill";

const PRINT_SOURCES: { value: PrintSource; label: string }[] = [
  { value: "scryfall", label: "Scryfall" },
  { value: "mpcfill", label: "MPCFill" },
];

export type ChangePrintDialogProps = {
  /** The card to start on. */
  initialSlotId: string;
  face: CardFace;
  open: boolean;
  onOpenChange: (details: { open: boolean }) => void;
};

/**
 * Picks another printing for a card, then steps to the next one. Choices apply
 * straight away and the dialog stays open. Its state lasts for one opening:
 * ChangePrintProvider remounts it for the next.
 */
export const ChangePrintDialog = ({
  initialSlotId,
  face,
  open,
  onOpenChange,
}: ChangePrintDialogProps) => {
  const { sortedSlots, onReplaceScryfallPrinting, onReplaceWithMpcFillImage } =
    useContext(ImagesContext);
  const defaultCardBack = useSettingsStore((state) => state.defaultCardBack);
  const defaultImportLanguage = useSettingsStore(
    (state) => state.settings.defaultImportLanguage,
  );

  const cards = getChangePrintCards(
    sortedSlots,
    face,
    defaultCardBack,
    IS_DESKTOP,
  );
  const [slotId, setSlotId] = useState(initialSlotId);
  const card = cards.find((item) => item.slotId === slotId);

  // Scryfall has no card backs to offer, only the fronts' own back faces,
  // which come along with the front.
  const canPickSource = IS_DESKTOP && face === "front";
  const [source, setSource] = useState<PrintSource>(() =>
    IS_DESKTOP && (face === "back" || (card && getIsGoogleImage(card.image)))
      ? "mpcfill"
      : "scryfall",
  );
  const [changeCopiesTogether, setChangeCopiesTogether] = useState(false);
  const [languageFilter, setLanguageFilter] = useState<ScryfallLanguageFilter>(
    defaultImportLanguage,
  );
  const [mpcFillFilters, setMpcFillFilters] = useState<MpcFillFilters>({
    fuzzySearch: false,
    sourceId: null,
  });
  const [isReplacing, setIsReplacing] = useState(false);

  // The card can go away while the dialog is open, if its image fails.
  if (!card) return null;

  const copies = getCopies(cards, card);
  const targets = changeCopiesTogether ? copies : [card];
  const targetIds = targets.map((target) => target.slotId);
  const targetImages = targets.map((target) => target.image);

  const steps = getChangePrintSteps(cards, card, changeCopiesTogether);
  const stepIndex = steps.indexOf(card);
  const previous = steps[stepIndex - 1];
  const next = steps[stepIndex + 1];

  /** Holds the dialog on this card until its new image has downloaded. */
  const trackReplacing = (replacement: Promise<void>) => {
    setIsReplacing(true);
    return replacement.finally(() => setIsReplacing(false));
  };

  return (
    <DialogRoot
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      scrollBehavior="inside"
    >
      <DialogContent>
        <DialogHeader>
          <Stack gap="3" width="full">
            <DialogTitle paddingEnd="8">
              Change print: {getImageName(card.image)}
            </DialogTitle>
            {canPickSource || copies.length > 1 ? (
              <HStack gap="4" flexWrap="wrap">
                {canPickSource ? (
                  <SegmentedControl
                    aria-label="Source"
                    size="sm"
                    items={PRINT_SOURCES}
                    value={source}
                    disabled={isReplacing}
                    onValueChange={(details) =>
                      setSource(details.value as PrintSource)
                    }
                  />
                ) : null}
                {copies.length > 1 ? (
                  <Checkbox
                    checked={changeCopiesTogether}
                    disabled={isReplacing}
                    onCheckedChange={(details) =>
                      setChangeCopiesTogether(details.checked === true)
                    }
                  >
                    Change all {copies.length} copies
                  </Checkbox>
                ) : null}
              </HStack>
            ) : null}
          </Stack>
        </DialogHeader>
        {/* Keyed so every card starts at the top with its own search. */}
        <DialogBody key={`${card.slotId}:${source}`}>
          {source === "mpcfill" ? (
            <Suspense
              fallback={
                <HStack justifyContent="center" paddingY="8">
                  <Spinner size="lg" />
                </HStack>
              }
            >
              <MpcFillPrintings
                initialQuery={getMpcFillSearchTerm(card.image)}
                image={card.image}
                targets={targetImages}
                filters={mpcFillFilters}
                onFiltersChange={setMpcFillFilters}
                onSelect={(data) =>
                  trackReplacing(
                    onReplaceWithMpcFillImage(targetIds, face, data),
                  )
                }
              />
            </Suspense>
          ) : (
            <ScryfallPrintings
              cardName={getScryfallSearchName(card.image)}
              image={card.image}
              targets={targetImages}
              languageFilter={languageFilter}
              onLanguageFilterChange={setLanguageFilter}
              onSelect={(printing) =>
                trackReplacing(onReplaceScryfallPrinting(targetIds, printing))
              }
            />
          )}
        </DialogBody>
        <DialogFooter justifyContent="space-between">
          <Button
            variant="outline"
            disabled={!previous || isReplacing}
            onClick={() => setSlotId(previous.slotId)}
          >
            <LuArrowLeft />
            Previous
          </Button>
          <Text fontSize="sm" color="fg.muted" aria-live="polite">
            Card {stepIndex + 1} of {steps.length}
          </Text>
          <Button
            variant="outline"
            disabled={!next || isReplacing}
            onClick={() => setSlotId(next.slotId)}
          >
            Next
            <LuArrowRight />
          </Button>
        </DialogFooter>
        <DialogCloseTrigger aria-label="Close" />
      </DialogContent>
    </DialogRoot>
  );
};
