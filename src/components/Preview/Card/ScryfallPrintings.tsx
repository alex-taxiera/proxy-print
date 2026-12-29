import {
  Button,
  createListCollection,
  HStack,
  SimpleGrid,
  Spinner,
  Stack,
  Text,
} from "@chakra-ui/react";
import type { ScryfallCard } from "@scryfall/api-types";
import { useMemo, useState } from "react";

import {
  SelectContent,
  SelectControl,
  SelectIndicatorGroup,
  SelectItem,
  SelectItemText,
  SelectLabel,
  SelectRoot,
  SelectTrigger,
  SelectValueText,
} from "@/components/ui/select";

import { Image, ScryfallImageData } from "@/context/ImagesContext";
import { getScryfallUris } from "@/queries/images";
import { useScryfallPrintings } from "@/queries/useScryfallPrintings";
import { getIsSamePicture } from "@/utils/change-print-queue";
import {
  SCRYFALL_LANGUAGES,
  ScryfallLanguageFilter,
} from "@/utils/scryfall-languages";

import { FallbackImage } from "./FallbackImage";

export type PrintingImages = {
  front: ScryfallImageData & { previewUri: string };
  back: ScryfallImageData | null;
};

const languageFilterCollection = createListCollection({
  items: [{ value: "all", label: "All languages" }, ...SCRYFALL_LANGUAGES],
});

const getPrintingImages = (card: ScryfallCard.Any): PrintingImages | null => {
  if ("image_uris" in card && card.image_uris?.png) {
    return {
      front: {
        uri: card.image_uris.png,
        name: card.name,
        previewUri:
          (card.image_uris as Record<string, string>).grid ??
          card.image_uris.png,
      },
      back: null,
    };
  }

  if ("card_faces" in card) {
    const [frontFace, backFace] = card.card_faces;
    const front =
      frontFace && "image_uris" in frontFace && frontFace.image_uris?.png
        ? {
            uri: frontFace.image_uris.png,
            name: frontFace.name,
            previewUri:
              (frontFace.image_uris as Record<string, string>).grid ??
              frontFace.image_uris.png,
          }
        : null;
    const back =
      backFace && "image_uris" in backFace && backFace.image_uris?.png
        ? { uri: backFace.image_uris.png, name: backFace.name }
        : null;

    return front
      ? {
          front,
          back,
        }
      : null;
  }

  return null;
};

const getLanguageLabel = (language: string) =>
  SCRYFALL_LANGUAGES.find((option) => option.value === language)?.label ??
  language;
const getLanguageFilterLabel = (language: ScryfallLanguageFilter) =>
  language === "all" ? "any language" : getLanguageLabel(language);

export type ScryfallPrintingsProps = {
  cardName: string;
  /** The image being looked at. */
  image: Image;
  /** Every image a choice replaces, `image` included. */
  targets: Image[];
  languageFilter: ScryfallLanguageFilter;
  onLanguageFilterChange: (language: ScryfallLanguageFilter) => void;
  onSelect: (printing: PrintingImages) => Promise<void>;
};

/** A card's printings on Scryfall, to pick one from. */
export const ScryfallPrintings = ({
  cardName,
  image,
  targets,
  languageFilter,
  onLanguageFilterChange,
  onSelect,
}: ScryfallPrintingsProps) => {
  // Kept from the start: replacing the card can change how its name is
  // spelled, which shouldn't reload the list.
  const [searchName] = useState(cardName);
  const {
    data,
    error,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
  } = useScryfallPrintings(searchName);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [selectedUri, setSelectedUri] = useState<string | null>(null);

  const allPrintings = useMemo(
    () =>
      data?.pages
        .map((page) => page.data)
        .flat()
        .map((card) => ({ card, images: getPrintingImages(card) }))
        .filter(
          (
            printing,
          ): printing is {
            card: ScryfallCard.Any;
            images: PrintingImages;
          } => printing.images !== null,
        ) ?? [],
    [data],
  );
  const printings =
    languageFilter === "all"
      ? allPrintings
      : allPrintings.filter(({ card }) => card.lang === languageFilter);

  const handleSelect = async (printing: PrintingImages) => {
    setSelectionError(null);
    setSelectedUri(printing.front.uri);

    try {
      await onSelect(printing);
    } catch (error) {
      setSelectionError(
        error instanceof Error
          ? error.message
          : "Unable to replace this card printing.",
      );
    }
    setSelectedUri(null);
  };

  if (isLoading) {
    return (
      <HStack justifyContent="center" paddingY="8">
        <Spinner size="lg" />
        <Text>Loading printings...</Text>
      </HStack>
    );
  }

  if (error) {
    return (
      <Text color="fg.error">
        {error instanceof Error
          ? error.message
          : "Unable to load card printings."}
      </Text>
    );
  }

  return (
    <Stack gap="4">
      {selectionError ? <Text color="fg.error">{selectionError}</Text> : null}
      <SelectRoot
        collection={languageFilterCollection}
        value={[languageFilter]}
        onValueChange={(details) =>
          onLanguageFilterChange(details.value[0] as ScryfallLanguageFilter)
        }
      >
        <SelectLabel>Language</SelectLabel>
        <SelectControl>
          <SelectTrigger>
            <SelectValueText />
          </SelectTrigger>
          <SelectIndicatorGroup />
        </SelectControl>
        <SelectContent>
          {languageFilterCollection.items.map((item) => (
            <SelectItem key={item.value} item={item}>
              <SelectItemText>{item.label}</SelectItemText>
            </SelectItem>
          ))}
        </SelectContent>
      </SelectRoot>
      <SimpleGrid columns={{ base: 2, sm: 3, md: 4 }} gap="3">
        {printings.map(({ card, images }) => {
          const isCurrent = getIsSamePicture(image, images.front.uri);
          const isUsedByAll = targets.every((target) =>
            getIsSamePicture(target, images.front.uri),
          );
          const isSelecting = selectedUri === images.front.uri;

          return (
            <Button
              key={card.id}
              variant={isCurrent ? "solid" : "outline"}
              colorPalette={isCurrent ? "accent" : undefined}
              height="auto"
              padding="1"
              whiteSpace="normal"
              disabled={isUsedByAll || selectedUri !== null}
              loading={isSelecting}
              onClick={() => void handleSelect(images)}
            >
              <Stack gap="1" width="full">
                <FallbackImage
                  key={images.front.previewUri}
                  uris={getScryfallUris(images.front.previewUri)}
                  alt={`${card.name}, ${card.set.toUpperCase()} ${card.collector_number}`}
                />
                <Text fontSize="xs" fontWeight="semibold">
                  {card.set.toUpperCase()} #{card.collector_number}
                </Text>
                <Text fontSize="xs" color="fg.muted">
                  {getLanguageLabel(card.lang)}
                </Text>
              </Stack>
            </Button>
          );
        })}
      </SimpleGrid>
      {printings.length === 0 ? (
        <Text color="fg.muted">
          {allPrintings.length === 0
            ? `Scryfall has no card named “${searchName}”.`
            : `No printings are available in ${getLanguageFilterLabel(languageFilter)}.`}
        </Text>
      ) : null}
      {hasNextPage ? (
        <Button
          alignSelf="center"
          variant="outline"
          loading={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          Load more
        </Button>
      ) : null}
    </Stack>
  );
};
