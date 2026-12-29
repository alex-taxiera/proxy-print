import { describe, expect, it } from "vitest";

import {
  formatDimensions,
  formatLength,
  formatLengthInBoth,
  lengthLimit,
  lengthText,
  lengthToMm,
} from "./length-units";

describe("lengths in inches", () => {
  it("shows and stores the same length", () => {
    expect(lengthText("63", "in")).toBe("2.4803");
    expect(lengthToMm("2.5", "in")).toBe("63.5");
    expect(lengthToMm("2.48", "in")).toBe("62.992");
    expect(lengthToMm("0.12", "in")).toBe("3.048");
    expect(lengthToMm("-0.1", "in")).toBe("-2.54");
  });

  it("gets back every stored 0.01 mm from what it shows", () => {
    for (let i = 0; i <= 25_000; i++) {
      const mm = String(i / 100);
      expect(lengthToMm(lengthText(mm, "in"), "in")).toBe(mm);
    }
  });

  it("keeps limits on the right side", () => {
    expect(lengthLimit(3.048, "in", "max")).toBe(0.12);
    expect(lengthLimit(2.9155, "in", "max") * 25.4).toBeLessThanOrEqual(2.9155);
    expect(lengthLimit(1, "in", "min") * 25.4).toBeGreaterThanOrEqual(1);
  });
});

describe("text that isn't a length yet", () => {
  it.each(["", "-", "."])("is kept as it is: %j", (text) => {
    expect(lengthToMm(text, "in")).toBe(text);
    expect(lengthText(text, "in")).toBe(text);
  });
});

it("leaves mm alone", () => {
  expect(lengthText("0.265", "mm")).toBe("0.265");
  expect(lengthToMm("63.", "mm")).toBe("63.");
  expect(lengthLimit(2.9155, "mm", "max")).toBe(2.9155);
});

it("writes lengths for people", () => {
  expect(formatLength(3.048, "in")).toBe("0.12 in");
  expect(formatLength(10, "mm")).toBe("10 mm");
  expect(formatLengthInBoth(3.048)).toBe("0.12 in (3.05 mm)");
  expect(formatDimensions(63, 88, "in")).toBe("2.48 × 3.465 in");
  expect(formatDimensions(63, 88, "mm")).toBe("63 × 88 mm");
});
