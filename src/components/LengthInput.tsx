import { useState } from "react";

import { InputGroup } from "@/components/ui/input-group";
import {
  NumberInputField,
  NumberInputRoot,
  type NumberInputProps,
} from "@/components/ui/number-input";

import type { Unit } from "@/context/SettingsContext";
import { lengthLimit, lengthText, lengthToMm } from "@/utils/length-units";

type Props = Omit<
  NumberInputProps,
  "value" | "defaultValue" | "min" | "max" | "step" | "children"
> & {
  /** The length in mm, as settings store it. */
  value: string;
  /** The unit it's shown and typed in. */
  unit: Unit;
  /** Limits and step, all in mm. */
  min?: number;
  max?: number;
  step?: number;
};

/**
 * A length field in the project's unit. The value goes in and comes out in
 * mm, so nothing that stores or uses it has to know which unit was typed.
 */
export const LengthInput = ({
  value,
  unit,
  min,
  max,
  step = 1,
  onValueChange,
  ...rest
}: Props) => {
  // What was typed, kept while it still stands for the value: converting back
  // from mm would rewrite "2." or "2.50" under the cursor.
  const [typed, setTyped] = useState({ text: "", mm: "", unit });
  const text =
    typed.mm === value && typed.unit === unit && value !== ""
      ? typed.text
      : lengthText(value, unit);

  return (
    <NumberInputRoot
      {...rest}
      min={min === undefined ? undefined : lengthLimit(min, unit, "min")}
      max={max === undefined ? undefined : lengthLimit(max, unit, "max")}
      step={unit === "mm" ? step : step < 0.1 ? 0.001 : 0.01}
      value={text}
      onValueChange={(details) => {
        // Leaving the field reports its text again; don't round the mm to it.
        if (details.value === text) return;
        const mm = lengthToMm(details.value, unit);
        setTyped({ text: details.value, mm, unit });
        onValueChange?.({ value: mm, valueAsNumber: Number(mm) });
      }}
    >
      <InputGroup endAddon={unit}>
        <NumberInputField />
      </InputGroup>
    </NumberInputRoot>
  );
};
