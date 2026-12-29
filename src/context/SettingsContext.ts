import * as zod from "zod";

import { formatLength, formatLengthInBoth } from "@/utils/length-units";
import { PRINT_MARGIN_MM } from "@/utils/print-margin";
import { SCRYFALL_LANGUAGE_CODES } from "@/utils/scryfall-languages";
import {
  UPSCALE_SETTING_VALUES,
  migrateLegacyUpscaleSetting,
} from "@/utils/upscale-methods";

export const CARD_DIMENSIONS = {
  // 2.48 x 3.46 in, so that with the print margin it is 2.72 x 3.7 in: a
  // 3264 x 4440 image at exactly 1200 DPI. People know it as 63 x 88 mm.
  standard: {
    width: 62.992,
    height: 87.884,
  },
  japanese: {
    width: 59,
    height: 86,
  },
  tarot: {
    width: 70,
    height: 120,
  },
} as const satisfies Record<string, { width: number; height: number }>;

export type CardSize = keyof typeof CARD_DIMENSIONS;

/** The most bleed that can print, in mm: all of the margin images carry. */
export const MAX_BLEED = PRINT_MARGIN_MM;

export const MAX_GUIDES_THICKNESS = 0.9;

const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** Guides straddle the cut line, so only half their thickness eats into bleed. */
export const getMaxBleedEdge = (guidesThickness: number | string) =>
  round4(Math.min(MAX_BLEED, MAX_BLEED - Number(guidesThickness) / 2));

export const getMaxGuidesThickness = (bleedEdge: number | string) =>
  round4(Math.min(MAX_GUIDES_THICKNESS, (MAX_BLEED - Number(bleedEdge)) * 2));

/**
 * The size a Standard card is known by, and what settings, bundles and print
 * jobs held for it before it matched the images made for it.
 */
const NOMINAL_STANDARD = { width: 63, height: 88 };

/** The named size these mm are, counting 63 x 88 as Standard. */
export const cardSizeName = (
  widthMm: number,
  heightMm: number,
): CardSize | null => {
  if (
    widthMm === NOMINAL_STANDARD.width &&
    heightMm === NOMINAL_STANDARD.height
  ) {
    return "standard";
  }
  return (
    (Object.keys(CARD_DIMENSIONS) as CardSize[]).find(
      (key) =>
        CARD_DIMENSIONS[key].width === widthMm &&
        CARD_DIMENSIONS[key].height === heightMm,
    ) ?? null
  );
};

/** The mm a named size goes by: 63 × 88 for Standard. */
export const cardSizeLabel = (name: CardSize): string => {
  const { width, height } =
    name === "standard" ? NOMINAL_STANDARD : CARD_DIMENSIONS[name];
  return `${width} × ${height} mm`;
};

/** Gives settings at 63 x 88 the size Standard has now. */
export const migrateNominalStandardSize = (raw: unknown): unknown => {
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("cardWidth" in raw && "cardHeight" in raw) ||
    Number(raw.cardWidth) !== NOMINAL_STANDARD.width ||
    Number(raw.cardHeight) !== NOMINAL_STANDARD.height
  ) {
    return raw;
  }
  const { width, height } = CARD_DIMENSIONS.standard;
  // Guides can be half the card's width at most, which is now a hair less.
  const maxGuideLength = width / 2;
  return {
    ...raw,
    cardWidth: width.toString(),
    cardHeight: height.toString(),
    ...("guideLength" in raw &&
      Number(raw.guideLength) > maxGuideLength &&
      Number(raw.guideLength) <= NOMINAL_STANDARD.width / 2 && {
        guideLength: maxGuideLength.toString(),
      }),
  };
};

export type Unit = "in" | "mm";
export type PrintMode =
  | "duplex"
  | "inline-faces"
  | "fronts-only"
  | "backs-only"
  | "side-by-side";

export const PAGE_DIMENSIONS = {
  letter: {
    width: 8.5,
    height: 11,
    unit: "in",
  },
  legal: {
    width: 8.5,
    height: 14,
    unit: "in",
  },
  tabloid: {
    width: 11,
    height: 17,
    unit: "in",
  },
  a4: {
    width: 210,
    height: 297,
    unit: "mm",
  },
  a3: {
    width: 297,
    height: 420,
    unit: "mm",
  },
  "a3+": {
    width: 329,
    height: 483,
    unit: "mm",
  },
} as const satisfies Record<
  string,
  { width: number; height: number; unit: Unit }
>;

export type PageSize = keyof typeof PAGE_DIMENSIONS;

export const pageSizeToNameMap = Object.fromEntries(
  Object.entries(PAGE_DIMENSIONS).map(([key, dimensions]) => [
    `${dimensions.width}${dimensions.unit}-${dimensions.height}${dimensions.unit}`,
    key,
  ]),
) as Record<`${number}${Unit}-${number}${Unit}`, PageSize>;

export const getMinSize = (
  settings: Settings,
  key: "pageWidth" | "pageHeight",
) => {
  const cardSize = settings[key === "pageWidth" ? "cardWidth" : "cardHeight"]; // mm
  const bleedEdge = Number(settings.bleedEdge); // mm
  const guidesThickness = Number(settings.guidesThickness);
  const minSize = Number(cardSize) + 2 * bleedEdge + guidesThickness;

  if (settings.unit === "in") {
    // Round up to 3 decimal places: multiply by 1000, round up, divide by 1000
    return (Math.ceil((minSize / 25.4) * 1000) / 1000).toFixed(3);
  }

  // Round up to 3 decimal places: multiply by 1000, round up, divide by 1000
  return (Math.ceil(minSize * 1000) / 1000).toFixed(3);
};

export const getMaxSize = (
  settings: Settings,
  key: "pageWidth" | "pageHeight",
) => {
  if (key === "pageWidth") {
    return Infinity;
  }

  const maxSize = 3000; // mm
  if (settings.unit === "in") {
    return (Math.floor((maxSize / 25.4) * 1000) / 1000).toFixed(3);
  }

  return (Math.floor(maxSize * 1000) / 1000).toFixed(3);
};

const SettingsObjectSchema = zod
  .object({
    filename: zod.string().min(1).max(50),
    bleedEdge: zod
      .string()
      .regex(/^\d+(\.\d+)?$/, "Must be a valid number")
      .refine((val) => parseFloat(val) >= 0, "Must be 0 or greater")
      .refine(
        (val) => parseFloat(val) <= MAX_BLEED,
        `Must be ${formatLengthInBoth(MAX_BLEED)} or less`,
      ),
    guidesColor: zod.string().min(1),
    guidesThickness: zod
      .string()
      .regex(/^\d+(\.\d+)?$/, "Must be a valid number")
      .refine((val) => parseFloat(val) >= 0, "Must be 0 or greater")
      .refine(
        (val) => parseFloat(val) <= MAX_GUIDES_THICKNESS,
        `Must be ${formatLengthInBoth(MAX_GUIDES_THICKNESS)} or less`,
      ),
    guidesAtBleedEdge: zod.boolean(),
    extendedGuidesOnly: zod.boolean(),
    backPagesShowGuides: zod.boolean(),
    guideLength: zod
      .string()
      .regex(/^\d+(\.\d+)?$/, "Must be a valid number")
      .refine((val) => parseFloat(val) >= 0, "Must be 0 or greater"),
    pageHeight: zod
      .string()
      .regex(/^\d+(\.\d+)?$/, "Must be a valid number")
      .refine((val) => parseInt(val) >= 1, "Must be 1 or greater"),
    pageWidth: zod
      .string()
      .regex(/^\d+(\.\d+)?$/, "Must be a valid number")
      .refine((val) => parseInt(val) >= 1, "Must be 1 or greater"),
    numberOfColumns: zod
      .string()
      .regex(/^\d+$/, "Must be a whole number")
      .refine((val) => parseInt(val) >= 1, "Must be 1 or greater"),
    unit: zod.enum(["in", "mm"]),
    cardWidth: zod
      .string()
      .regex(/^\d+(\.\d+)?$/, "Must be a valid number")
      .refine(
        (val) => parseInt(val) >= 1,
        `Must be ${formatLengthInBoth(1)} or greater`,
      )
      .refine(
        (val) => parseInt(val) <= 250,
        `Must be ${formatLengthInBoth(250)} or less`,
      ),
    cardHeight: zod
      .string()
      .regex(/^\d+(\.\d+)?$/, "Must be a valid number")
      .refine(
        (val) => parseInt(val) >= 1,
        `Must be ${formatLengthInBoth(1)} or greater`,
      )
      .refine(
        (val) => parseInt(val) <= 250,
        `Must be ${formatLengthInBoth(250)} or less`,
      ),
    rowGap: zod
      .string()
      .regex(/^\d+(\.\d+)?$/, "Must be a valid number")
      .refine((val) => parseInt(val) >= 0, "Must be 0 or greater")
      .refine(
        (val) => parseInt(val) <= 100,
        `Must be ${formatLengthInBoth(100)} or less`,
      ),
    columnGap: zod
      .string()
      .regex(/^\d+(\.\d+)?$/, "Must be a valid number")
      .refine((val) => parseInt(val) >= 0, "Must be 0 or greater")
      .refine(
        (val) => parseInt(val) <= 100,
        `Must be ${formatLengthInBoth(100)} or less`,
      ),
    maxDpi: zod
      .string()
      .regex(/^\d+$/, "Must be a whole number")
      .refine((val) => parseInt(val) >= 300, "Must be 300 or greater")
      .refine((val) => parseInt(val) <= 1200, "Must be 1200 or less"),
    convertToJpg: zod.boolean(),
    jpgQuality: zod
      .string()
      .regex(/^\d*\.?\d+$/, "Must be a valid number")
      .refine((val) => {
        const num = parseFloat(val);
        return num >= 0.1 && num <= 1;
      }, "Must be between 0.1 and 1"),
    upscaleMethod: zod.enum(UPSCALE_SETTING_VALUES).default("none"),
    defaultImportLanguage: zod.enum(SCRYFALL_LANGUAGE_CODES).default("en"),
    printMode: zod.enum([
      "duplex",
      "side-by-side",
      "inline-faces",
      "fronts-only",
      "backs-only",
    ]),
    offsetX: zod
      .string()
      .refine((v) => isFinite(Number(v)), "Must be a valid number"),
    offsetY: zod
      .string()
      .refine((v) => isFinite(Number(v)), "Must be a valid number"),
    pageRotation: zod
      .string()
      .refine((v) => isFinite(Number(v)), "Must be a valid number"),
    backOffsetX: zod
      .string()
      .refine((v) => isFinite(Number(v)), "Must be a valid number"),
    backOffsetY: zod
      .string()
      .refine((v) => isFinite(Number(v)), "Must be a valid number"),
    backPageRotation: zod
      .string()
      .refine((v) => isFinite(Number(v)), "Must be a valid number"),
    useBackCardSpacing: zod.boolean(),
    backRowGap: zod
      .string()
      .regex(/^\d+(\.\d+)?$/, "Must be a valid number")
      .refine((val) => parseInt(val) >= 0, "Must be 0 or greater")
      .refine(
        (val) => parseInt(val) <= 100,
        `Must be ${formatLengthInBoth(100)} or less`,
      ),
    backColumnGap: zod
      .string()
      .regex(/^\d+(\.\d+)?$/, "Must be a valid number")
      .refine((val) => parseInt(val) >= 0, "Must be 0 or greater")
      .refine(
        (val) => parseInt(val) <= 100,
        `Must be ${formatLengthInBoth(100)} or less`,
      ),
    useBackBleedEdge: zod.boolean(),
    backBleedEdge: zod
      .string()
      .regex(/^\d+(\.\d+)?$/, "Must be a valid number")
      .refine((val) => parseFloat(val) >= 0, "Must be 0 or greater")
      .refine(
        (val) => parseFloat(val) <= MAX_BLEED,
        `Must be ${formatLengthInBoth(MAX_BLEED)} or less`,
      ),
  })
  .superRefine((data, ctx) => {
    const {
      pageWidth,
      pageHeight,
      guidesThickness,
      bleedEdge,
      guideLength,
      cardWidth,
    } = data;
    const minPageWidth = getMinSize(data, "pageWidth");
    const minPageHeight = getMinSize(data, "pageHeight");

    if (Number(guideLength) > Number(cardWidth) / 2) {
      ctx.addIssue({
        code: "custom",
        message: `Guide length must be less than or equal to half of card width (${formatLength(Number(cardWidth) / 2, data.unit)})`,
        path: ["guideLength"],
      });
    }

    if (Number(bleedEdge) > getMaxBleedEdge(guidesThickness)) {
      ctx.addIssue({
        code: "custom",
        message: `Bleed edge and guides thickness must be less than or equal to ${formatLengthInBoth(MAX_BLEED)} (guides count at half thickness)`,
        path: ["guidesThickness"],
      });
      ctx.addIssue({
        code: "custom",
        message: `Bleed edge and guides thickness must be less than or equal to ${formatLengthInBoth(MAX_BLEED)} (guides count at half thickness)`,
        path: ["bleedEdge"],
      });
    }

    if (
      data.useBackBleedEdge &&
      Number(data.backBleedEdge) > getMaxBleedEdge(guidesThickness)
    ) {
      ctx.addIssue({
        code: "custom",
        message: `Back bleed edge and guides thickness must be less than or equal to ${formatLengthInBoth(MAX_BLEED)} (guides count at half thickness)`,
        path: ["backBleedEdge"],
      });
    }

    if (Number(pageWidth) < Number(minPageWidth)) {
      ctx.addIssue({
        code: "custom",
        message: `Must be greater than or equal to ${minPageWidth}`,
        path: ["pageWidth"],
      });
    }

    if (Number(pageHeight) < Number(minPageHeight)) {
      ctx.addIssue({
        code: "custom",
        message: `Must be greater than or equal to ${minPageHeight}`,
        path: ["pageHeight"],
      });
    }
  });

/**
 * Settings, accepting the pre-v12 `upscaleScryfallImages` boolean and the
 * pre-v14 size of a Standard card as input.
 */
export const SettingsSchema = zod.preprocess(
  (raw) => migrateNominalStandardSize(migrateLegacyUpscaleSetting(raw)),
  SettingsObjectSchema,
);

export type Settings = zod.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS = {
  cardHeight: CARD_DIMENSIONS.standard.height.toString(),
  cardWidth: CARD_DIMENSIONS.standard.width.toString(),
  filename: "cards",
  unit: PAGE_DIMENSIONS.letter.unit,
  pageWidth: PAGE_DIMENSIONS.letter.width.toString(),
  pageHeight: PAGE_DIMENSIONS.letter.height.toString(),
  numberOfColumns: "3",
  bleedEdge: "0",
  guidesColor: "#adff2f",
  guidesThickness: "0.265",
  guidesAtBleedEdge: false,
  extendedGuidesOnly: false,
  backPagesShowGuides: false,
  rowGap: "0",
  columnGap: "0",
  maxDpi: "1200",
  convertToJpg: false,
  jpgQuality: "0.95",
  upscaleMethod: "none",
  defaultImportLanguage: "en",
  printMode: "inline-faces",
  offsetX: "0",
  offsetY: "0",
  pageRotation: "0",
  backOffsetX: "0",
  backOffsetY: "0",
  backPageRotation: "0",
  guideLength: "0",
  useBackCardSpacing: false,
  backRowGap: "0",
  backColumnGap: "0",
  useBackBleedEdge: false,
  backBleedEdge: "0",
} as const satisfies Settings;
