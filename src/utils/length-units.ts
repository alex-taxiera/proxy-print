import type { Unit } from "@/context/SettingsContext";

// Lengths are stored in mm, whatever unit the project shows them in: saved
// projects, presets and print jobs all hold mm. These turn them into text for
// people and back.

const MM_PER_IN = 25.4;

/** Decimals an inch field shows: fine enough to tell every 0.01 mm apart. */
const INCH_DECIMALS = 4;

/** A number without trailing zeros or an exponent. */
const plain = (value: number, decimals: number) =>
  Number(value.toFixed(decimals)) === 0
    ? "0"
    : value.toFixed(decimals).replace(/\.?0+$/, "");

/** The text for a stored length in a field of this unit. */
export const lengthText = (mm: string, unit: Unit): string => {
  if (unit === "mm" || mm.trim() === "" || !Number.isFinite(Number(mm))) {
    return mm;
  }
  return plain(Number(mm) / MM_PER_IN, INCH_DECIMALS);
};

/** The stored length for what was typed. What isn't a number is kept as is. */
export const lengthToMm = (text: string, unit: Unit): string => {
  if (unit === "mm" || text.trim() === "" || !Number.isFinite(Number(text))) {
    return text;
  }
  const mm = Number(text) * MM_PER_IN;
  // 63 mm shows as 2.4803 in, so typing that means 63 and not 62.99962.
  const rounded = plain(mm, 2);
  return Number(lengthText(rounded, unit)) === Number(text)
    ? rounded
    : plain(mm, 5);
};

/** A field's limit in its unit, rounded so that it stays inside the limit. */
export const lengthLimit = (
  mm: number,
  unit: Unit,
  side: "min" | "max",
): number => {
  if (unit === "mm") return mm;
  const scale = 10 ** INCH_DECIMALS;
  const scaled = (mm / MM_PER_IN) * scale;
  return (
    (side === "max" ? Math.floor(scaled + 1e-6) : Math.ceil(scaled - 1e-6)) /
    scale
  );
};

/** A length for a sentence: "0.12 in", or "3.05 mm". */
export const formatLength = (mm: number, unit: Unit): string =>
  unit === "in" ? `${plain(mm / MM_PER_IN, 3)} in` : `${plain(mm, 2)} mm`;

/** A size for a sentence: "2.48 × 3.465 in". */
export const formatDimensions = (
  widthMm: number,
  heightMm: number,
  unit: Unit,
): string => {
  const [width] = formatLength(widthMm, unit).split(" ");
  return `${width} × ${formatLength(heightMm, unit)}`;
};

/** A length in both units, where the reader's isn't known: "0.12 in (3.05 mm)". */
export const formatLengthInBoth = (mm: number): string =>
  `${formatLength(mm, "in")} (${formatLength(mm, "mm")})`;
