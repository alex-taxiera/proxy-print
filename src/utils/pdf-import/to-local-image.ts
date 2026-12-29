import type { LocalImageData } from "@/context/ImagesContext";

import type { ExtractedCard, ExtractedCardKind } from "./types";

/**
 * Whether each kind has its margin. It was measured on the page, so it needn't
 * be judged again from the image's shape, which can't tell on a square card.
 */
const MARGIN_BY_KIND = {
  normalized: "yes",
  bare: "no",
  asIs: "auto",
} as const satisfies Record<ExtractedCardKind, LocalImageData["margin"]>;

/** The image an extracted card is imported as. */
export const toLocalImage = ({
  file,
  hash,
  kind,
}: Pick<ExtractedCard, "file" | "hash" | "kind">): LocalImageData => ({
  file,
  hash,
  margin: MARGIN_BY_KIND[kind],
});
