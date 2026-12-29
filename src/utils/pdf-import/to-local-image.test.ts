import { expect, it } from "vitest";

import { toLocalImage } from "./to-local-image";

it("says what was measured of each card's margin", () => {
  const card = { file: new File([], "card.jpg"), hash: "h" };
  expect(toLocalImage({ ...card, kind: "normalized" })).toEqual({
    ...card,
    margin: "yes",
  });
  expect(toLocalImage({ ...card, kind: "bare" }).margin).toBe("no");
  expect(toLocalImage({ ...card, kind: "asIs" }).margin).toBe("auto");
});
