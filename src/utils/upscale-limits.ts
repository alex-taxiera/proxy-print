/**
 * Every upscale method multiplies each side by 4, so the output has 16×
 * the pixels, at 4 bytes each, plus copies along the way. Past about 3MP in,
 * that is a canvas browsers refuse (the MPC CDN serves cards at 1500 DPI,
 * around 19MP), and the image is already beyond what printing uses.
 */
export const MAX_UPSCALE_INPUT_PIXELS = 3_000_000;

export const shouldUpscale = (width: number, height: number) =>
  width > 0 && height > 0 && width * height <= MAX_UPSCALE_INPUT_PIXELS;
