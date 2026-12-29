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
import { scheduleCardSizeRedraw } from "@/queries/card-size-redraw";
import { useSettingsStore } from "@/store/settingsStore";

const calculatePageDimensions = (value: string, unit: Settings["unit"]) => {
  const convertedValue =
    unit === "in" ? Number(value) / 25.4 : Number(value) * 25.4;
  const rounded = Math.round(convertedValue * 100) / 100;
  return rounded.toString();
};

export const useSettingsFormState = () => {
  const formState = useSettingsStore((s) => s.formState);
  const setFormState = useSettingsStore((s) => s.setFormState);

  const queryClient = useQueryClient();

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

  const handle = (updates: Partial<Settings>) => {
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

    if (
      updatedKeys.includes("cardHeight") ||
      updatedKeys.includes("cardWidth")
    ) {
      scheduleCardSizeRedraw(queryClient);
    }
  };

  const buildTextInputChangeHandler =
    (key: keyof Settings) => (event: React.ChangeEvent<HTMLInputElement>) => {
      handle({ [key]: event.target.value });
    };

  const buildNumberInputChangeHandler =
    (key: keyof Settings) => (details: NumberInputValueChangeDetails) => {
      handle({ [key]: details.value });
    };

  const buildCheckboxChangeHandler =
    (key: keyof Settings) => (details: CheckboxCheckedChangeDetails) => {
      handle({ [key]: details.checked });
    };

  const buildSelectChangeHandler =
    (key: keyof Settings) => (details: SelectValueChangeDetails) => {
      handle({ [key]: details.value[0] });
    };

  const cardSizeChangeHandler = (details: SelectValueChangeDetails) => {
    const name = details.value[0];
    if (!(name in CARD_DIMENSIONS)) return;
    const { width, height } = CARD_DIMENSIONS[name as CardSize];

    handle({ cardHeight: height.toString(), cardWidth: width.toString() });
  };

  const isLandscape =
    Number(formState.pageWidth) > Number(formState.pageHeight);

  const pageSizeChangeHandler = (details: SelectValueChangeDetails) => {
    const value = details.value[0] as `${number}${Unit}-${number}${Unit}`;
    const pageSize = pageSizeToNameMap[value];

    const pageWidth = PAGE_DIMENSIONS[pageSize].width;
    const pageHeight = PAGE_DIMENSIONS[pageSize].height;

    handle({
      pageWidth: isLandscape ? pageHeight.toString() : pageWidth.toString(),
      pageHeight: isLandscape ? pageWidth.toString() : pageHeight.toString(),
      unit: PAGE_DIMENSIONS[pageSize].unit,
    });
  };

  const buildColorPickerChangeHandler =
    (key: keyof Settings) => (details: ColorPickerValueChangeDetails) => {
      handle({ [key]: details.value.toString("hex") });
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
