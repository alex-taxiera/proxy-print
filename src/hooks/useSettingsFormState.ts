import {
  NumberInputValueChangeDetails,
  CheckboxCheckedChangeDetails,
  SelectValueChangeDetails,
  ColorPickerValueChangeDetails,
} from "@ark-ui/react";
import { useQueryClient } from "@tanstack/react-query";

import {
  Settings,
  PAGE_DIMENSIONS,
  SettingsSchema,
  DEFAULT_SETTINGS,
  cardSizeName,
  type CardSize,
  CARD_DIMENSIONS,
  pageSizeToNameMap,
  Unit,
} from "@/context/SettingsContext";
import { isEditableImage, rerenderImage } from "@/queries/image-margin";
import { ImageQueryData, imagesQueryKey } from "@/queries/images";
import { useSettingsStore } from "@/store/settingsStore";

/**
 * Wait for every image, keeping the ones that re-rendered. One image the
 * browser can't decode (or whose stored file is gone) keeps its old render
 * instead of failing the whole card size change.
 */
const settledValues = async <T>(promises: Promise<T>[]): Promise<T[]> => {
  const results = await Promise.allSettled(promises);
  return results.flatMap((result) => {
    if (result.status === "fulfilled") return [result.value];
    console.warn(
      "Couldn't re-render an image for the new card size",
      result.reason,
    );
    return [];
  });
};

const useHandleBleedEdgeForCardSizeChange = () => {
  const queryClient = useQueryClient();

  return async (settings: Settings) => {
    const cardWidth = Number(settings.cardWidth);
    const cardHeight = Number(settings.cardHeight);
    // Mid-edit values (an emptied field is 0) would render every card at a
    // meaningless size; wait for a real one.
    if (!(cardWidth > 0 && cardHeight > 0)) return;

    // Cards without an original can't be rendered again: MPCFill's, and
    // imported ones (see src/utils/transfer), which are bundled as rendered.
    const rendered = await settledValues(
      queryClient
        .getQueriesData<ImageQueryData>({ queryKey: imagesQueryKey() })
        .map(async ([key, image]) =>
          isEditableImage(image)
            ? {
                key,
                next: await rerenderImage(key, image, cardWidth, cardHeight),
              }
            : null,
        ),
    );

    for (const result of rendered) {
      if (!result) continue;
      queryClient.setQueryData<ImageQueryData>(
        result.key,
        (old) => old && { ...old, ...result.next },
      );
    }
  };
};

const calculatePageDimensions = (value: string, unit: Settings["unit"]) => {
  const convertedValue =
    unit === "in" ? Number(value) / 25.4 : Number(value) * 25.4;
  const rounded = Math.round(convertedValue * 100) / 100;
  return rounded.toString();
};

export const useSettingsFormState = () => {
  const formState = useSettingsStore((s) => s.formState);
  const setFormState = useSettingsStore((s) => s.setFormState);

  const handleBleedEdgeForCardSizeChange =
    useHandleBleedEdgeForCardSizeChange();

  const formErrors = (() => {
    const { error } = SettingsSchema.safeParse(formState);
    const keys = Object.keys(DEFAULT_SETTINGS) as Array<keyof Settings>;

    return keys.reduce(
      (errorMap, key) => ({
        ...errorMap,
        [key]: error?.issues.filter((issue) => issue.path.includes(key)) ?? [],
      }),
      {} as Record<keyof Settings, NonNullable<typeof error>["issues"]>,
    );
  })();

  const handle = async (updates: Partial<Settings>) => {
    const nextState = {
      ...formState,
      ...Object.fromEntries(
        Object.entries(updates).map(([key, value]) => [
          key,
          value ?? DEFAULT_SETTINGS[key as keyof Settings],
        ]),
      ),
    };

    const updatedKeys = Object.keys(updates) as Array<keyof Settings>;

    if (
      updatedKeys.includes("cardHeight") ||
      updatedKeys.includes("cardWidth")
    ) {
      await handleBleedEdgeForCardSizeChange(nextState);
    }

    if (
      nextState.unit !== formState.unit &&
      !updatedKeys.includes("pageHeight") &&
      !updatedKeys.includes("pageWidth")
    ) {
      nextState.pageHeight = calculatePageDimensions(
        nextState.pageHeight,
        nextState.unit,
      );
      nextState.pageWidth = calculatePageDimensions(
        nextState.pageWidth,
        nextState.unit,
      );
    }

    setFormState(nextState);
  };

  const buildTextInputChangeHandler =
    (key: keyof Settings) => (event: React.ChangeEvent<HTMLInputElement>) => {
      void handle({ [key]: event.target.value });
    };

  const buildNumberInputChangeHandler =
    (key: keyof Settings) => (details: NumberInputValueChangeDetails) => {
      void handle({ [key]: details.value });
    };

  const buildCheckboxChangeHandler =
    (key: keyof Settings) => (details: CheckboxCheckedChangeDetails) => {
      void handle({ [key]: details.checked });
    };

  const buildSelectChangeHandler =
    (key: keyof Settings) => (details: SelectValueChangeDetails) => {
      void handle({ [key]: details.value[0] });
    };

  const cardSizeChangeHandler = (details: SelectValueChangeDetails) => {
    const cardSize = details.value[0] as CardSize;

    void handle({
      cardHeight: CARD_DIMENSIONS[cardSize].height.toString(),
      cardWidth: CARD_DIMENSIONS[cardSize].width.toString(),
    });
  };

  const isLandscape =
    Number(formState.pageWidth) > Number(formState.pageHeight);

  const pageSizeChangeHandler = (details: SelectValueChangeDetails) => {
    const value = details.value[0] as `${number}${Unit}-${number}${Unit}`;
    const pageSize = pageSizeToNameMap[value];

    const pageWidth = PAGE_DIMENSIONS[pageSize].width;
    const pageHeight = PAGE_DIMENSIONS[pageSize].height;

    void handle({
      pageWidth: isLandscape ? pageHeight.toString() : pageWidth.toString(),
      pageHeight: isLandscape ? pageWidth.toString() : pageHeight.toString(),
      unit: PAGE_DIMENSIONS[pageSize].unit,
    });
  };

  const buildColorPickerChangeHandler =
    (key: keyof Settings) => (details: ColorPickerValueChangeDetails) => {
      void handle({ [key]: details.value.toString("hex") });
    };

  const cardSizeValue: CardSize | "custom" =
    cardSizeName(Number(formState.cardWidth), Number(formState.cardHeight)) ??
    "custom";

  const pageSizeValue = isLandscape
    ? `${formState.pageHeight}${formState.unit}-${formState.pageWidth}${formState.unit}`
    : `${formState.pageWidth}${formState.unit}-${formState.pageHeight}${formState.unit}`;

  return {
    formState,
    setFormState,
    formErrors,
    handle,
    buildTextInputChangeHandler,
    buildNumberInputChangeHandler,
    buildCheckboxChangeHandler,
    buildSelectChangeHandler,
    cardSizeChangeHandler,
    pageSizeChangeHandler,
    buildColorPickerChangeHandler,
    cardSizeValue,
    pageSizeValue,
  };
};
