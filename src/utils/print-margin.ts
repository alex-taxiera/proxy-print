/**
 * The print margin around a card, on every edge. The one size used to check an
 * image for a margin, generate one, crop a PDF's cards to, and draw cards in
 * the preview and the PDF. They have to agree, or a card prints slightly off
 * its real size.
 */
export const PRINT_MARGIN_IN = 0.12;

/**
 * The same margin in mm, which card sizes are kept in: 3.048. Rounded because
 * the product comes out a hair under that, and 0.12in of bleed would then be
 * over the limit.
 */
export const PRINT_MARGIN_MM = Math.round(PRINT_MARGIN_IN * 25.4 * 1000) / 1000;

/**
 * How wide to draw an image so that it covers the card and its margin. One
 * made for the card fits exactly; a wider or taller one is cropped evenly
 * rather than leaving part of the card blank. The preview does the same with
 * `object-fit: cover`.
 */
export const coveringWidthMm = (
  cardWidthMm: number,
  cardHeightMm: number,
  imageAspectRatio: number,
): number =>
  Math.max(
    cardWidthMm + PRINT_MARGIN_MM * 2,
    (cardHeightMm + PRINT_MARGIN_MM * 2) * imageAspectRatio,
  );
