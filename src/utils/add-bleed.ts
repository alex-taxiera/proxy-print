import { CARD_DIMENSIONS } from "@/context/SettingsContext";

import {
  darkenEdgePixels,
  getEdgeBandPx,
  NEAR_BLACK_THRESHOLD,
} from "./darken-edges";
import { PRINT_MARGIN_MM } from "./print-margin";

/**
 * Card sizes come straight from form inputs, so an empty field arrives as 0.
 * The DPI math divides by them, which turns every canvas size into Infinity.
 */
export const isUsableCardSize = (widthMm: number, heightMm: number) =>
  Number.isFinite(widthMm) &&
  Number.isFinite(heightMm) &&
  widthMm > 0 &&
  heightMm > 0;

/**
 * Calculates DPI from image dimensions and target physical size
 * @param imageWidth - Width of the image in pixels
 * @param imageHeight - Height of the image in pixels
 * @param targetWidthMm - Target width in mm
 * @param targetHeightMm - Target height in mm
 * @returns DPI value
 */
export function calculateDpi(
  imageWidth: number,
  imageHeight: number,
  targetWidthMm: number,
  targetHeightMm: number,
): number {
  // Convert mm to inches (1 inch = 25.4mm)
  const targetWidthInches = targetWidthMm / 25.4;
  const targetHeightInches = targetHeightMm / 25.4;

  // Calculate DPI for both dimensions and use the average
  const dpiWidth = imageWidth / targetWidthInches;
  const dpiHeight = imageHeight / targetHeightInches;

  return Math.round((dpiWidth + dpiHeight) / 2);
}

/**
 * How far off an image's sides may be, in pixels: a stray pixel, and half of
 * one for the card size not coming to a whole number.
 */
const PIXEL_SLACK = 1.5;

/**
 * Resolutions card images are usually made at, for `matchesCommonDpi`. Kept far
 * apart, so a card with the margin at one isn't mistaken for a bare one at the
 * next.
 */
const COMMON_DPIS = [72, 96, 150, 200, 300, 400, 600, 800, 1200, 2400];

/** Whether the image is this physical size at a usual DPI. */
const matchesCommonDpi = (
  imageWidth: number,
  imageHeight: number,
  widthMm: number,
  heightMm: number,
) =>
  COMMON_DPIS.some(
    (dpi) =>
      Math.abs(imageWidth - (widthMm / 25.4) * dpi) <= PIXEL_SLACK &&
      Math.abs(imageHeight - (heightMm / 25.4) * dpi) <= PIXEL_SLACK,
  );

/** How far apart two aspect ratios are; the same with both turned sideways. */
const ratioDistance = (a: number, b: number) => Math.abs(Math.log(a / b));

/**
 * Detects if an image needs bleed added, or already includes a print margin:
 * PRINT_MARGIN_MM on every edge of the card size.
 *
 * An image only tells us its shape, so the card size with and without the
 * margin are compared by aspect ratio. Two cases need more than that:
 * - The margin barely changes the shape of a square or nearly square card, so
 *   when the two are within a pixel's rounding, the one that comes out at a
 *   usual DPI wins. If that can't tell either, bleed is added.
 * - An image of a bare card in another of the app's sizes can be closer to
 *   this size with the margin than without. It has no margin. One of another
 *   size that does include its margin still has it.
 *
 * @param imageWidth - Width of the image in pixels
 * @param imageHeight - Height of the image in pixels
 * @param targetWidthMm - Target width without bleed in mm
 * @param targetHeightMm - Target height without bleed in mm
 * @returns true if the image has no print margin of its own, false otherwise
 */
export function needsBleed(
  imageWidth: number,
  imageHeight: number,
  targetWidthMm: number,
  targetHeightMm: number,
): boolean {
  if (
    !isUsableCardSize(targetWidthMm, targetHeightMm) ||
    !(imageWidth > 0 && imageHeight > 0)
  ) {
    return false;
  }

  const marginWidthMm = targetWidthMm + PRINT_MARGIN_MM * 2;
  const marginHeightMm = targetHeightMm + PRINT_MARGIN_MM * 2;

  const imageRatio = imageWidth / imageHeight;
  const toBare = ratioDistance(imageRatio, targetWidthMm / targetHeightMm);
  const toMargin = ratioDistance(imageRatio, marginWidthMm / marginHeightMm);
  // The most that the pixel slack can move the ratio.
  const rounding = PIXEL_SLACK / imageWidth + PIXEL_SLACK / imageHeight;

  if (Math.abs(toBare - toMargin) <= rounding) {
    return (
      matchesCommonDpi(
        imageWidth,
        imageHeight,
        targetWidthMm,
        targetHeightMm,
      ) ||
      !matchesCommonDpi(imageWidth, imageHeight, marginWidthMm, marginHeightMm)
    );
  }

  if (toBare < toMargin) return true;

  // Closer to this size with the margin. It's still a bare card if it is one
  // of another named size, unless it fits one of those with the margin.
  const isLandscape = targetWidthMm > targetHeightMm;
  const toNamed = (marginMm: number) =>
    Math.min(
      ...Object.values(CARD_DIMENSIONS).map(({ width, height }) => {
        const ratio = (width + marginMm * 2) / (height + marginMm * 2);
        return ratioDistance(imageRatio, isLandscape ? 1 / ratio : ratio);
      }),
    );
  return toNamed(0) + rounding < Math.min(toMargin, toNamed(PRINT_MARGIN_MM));
}

/**
 * Wrapper function that takes an image file and extracts the image dimensions to determine bleed needs.
 * This is the main entry point for checking if an uploaded image needs bleed.
 *
 * @param imageFile - The image
 * @param targetWidthMm - Target width without bleed in mm
 * @param targetHeightMm - Target height without bleed in mm
 * @returns Promise<boolean> - true if the image needs bleed for proper formatting
 */
export function needsBleedFromFile(
  imageFile: Blob,
  targetWidthMm: number,
  targetHeightMm: number,
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(imageFile);
    const img = new Image();

    img.onload = () => {
      URL.revokeObjectURL(url);
      const result = needsBleed(
        img.width,
        img.height,
        targetWidthMm,
        targetHeightMm,
      );
      resolve(result);
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to load image from file"));
    };

    img.src = url;
  });
}

export type AddBleedEdgeOptions = {
  /**
   * Flatten the near-black border to pure black before extending it, so the
   * generated bleed is built from the darkened pixels.
   */
  darkenEdges?: boolean;
};

export function addBleedEdge(
  src: Blob,
  mimeType: string,
  targetWidthMm: number,
  targetHeightMm: number,
  { darkenEdges = false }: AddBleedEdgeOptions = {},
): Promise<Blob> {
  if (!isUsableCardSize(targetWidthMm, targetHeightMm)) {
    return Promise.resolve(src);
  }

  const url = URL.createObjectURL(src);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to load image for bleed"));
    };

    // Canvas calls throw when the browser can't back a canvas that size
    // (out of memory, or Firefox's "could not create basic draw target").
    // An exception thrown in an onload handler would escape as a global
    // error and leave this promise pending, so reject with it instead.
    const settleOnThrow =
      <T extends unknown[]>(handler: (...args: T) => void) =>
      (...args: T) => {
        try {
          handler(...args);
        } catch (error) {
          URL.revokeObjectURL(url);
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      };

    img.onload = settleOnThrow(() => {
      const aspectRatio = img.width / img.height;
      // Calculate DPI from image dimensions and target size
      const dpi = calculateDpi(
        img.width,
        img.height,
        targetWidthMm,
        targetHeightMm,
      );
      const mmToPixels = dpi / 25.4;
      const targetCardWidth = Math.round(targetWidthMm * mmToPixels);
      const targetCardHeight = Math.round(targetHeightMm * mmToPixels);
      const bleed = Math.round(PRINT_MARGIN_MM * mmToPixels);
      const finalWidth = targetCardWidth + bleed * 2;
      const finalHeight = targetCardHeight + bleed * 2;
      const blackThreshold = NEAR_BLACK_THRESHOLD;
      const blackToleranceRatio = 0.7; // how much of the edge must be black to switch modes

      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d")!;
      canvas.width = finalWidth;
      canvas.height = finalHeight;

      const targetAspect = targetCardWidth / targetCardHeight;

      let drawWidth = targetCardWidth;
      let drawHeight = targetCardHeight;
      let offsetX = 0;
      let offsetY = 0;

      if (aspectRatio > targetAspect) {
        drawHeight = targetCardHeight;
        drawWidth = img.width * (targetCardHeight / img.height);
        offsetX = (drawWidth - targetCardWidth) / 2;
      } else {
        drawWidth = targetCardWidth;
        drawHeight = img.height * (targetCardWidth / img.width);
        offsetY = (drawHeight - targetCardHeight) / 2;
      }

      const temp = document.createElement("canvas");
      temp.width = targetCardWidth;
      temp.height = targetCardHeight;
      const tempCtx = temp.getContext("2d", { willReadFrequently: true })!;
      tempCtx.drawImage(img, -offsetX, -offsetY, drawWidth, drawHeight);

      // Scale corner size and sample inset based on DPI (base size at 300 DPI)
      const baseDpi = 300;
      const dpiScale = dpi / baseDpi;
      // getImageData throws on a zero-sized rect, which very low DPI rounds to.
      const cornerSize = Math.max(1, Math.round(30 * dpiScale));
      const sampleInset = Math.round(10 * dpiScale);

      const averageColor = (
        x: number,
        y: number,
        w: number,
        h: number,
      ): string => {
        const data = tempCtx.getImageData(x, y, w, h).data;
        let r = 0,
          g = 0,
          b = 0,
          count = 0;

        for (let i = 0; i < data.length; i += 4) {
          const alpha = data[i + 3];
          if (alpha === 0) continue;
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          count++;
        }

        if (count === 0) return "#000";

        r = Math.round(r / count);
        g = Math.round(g / count);
        b = Math.round(b / count);

        return `rgb(${r}, ${g}, ${b})`;
      };

      const fillIfLight = (
        r: number,
        g: number,
        b: number,
        a: number,
      ): boolean => a === 0 || (r > 200 && g > 200 && b > 200);

      const cornerRadiusMm = 2.5;
      const cornerRadiusPx = Math.max(
        1,
        Math.round(cornerRadiusMm * mmToPixels),
      );
      const cornerOverlapMm = 0.4;
      const cornerOverlapPx = Math.max(
        1,
        Math.round(cornerOverlapMm * mmToPixels),
      );

      const cornerConfigs = [
        {
          rectX: 0,
          rectY: 0,
          isLeft: true,
          isTop: true,
        },
        {
          rectX: temp.width - cornerSize,
          rectY: 0,
          isLeft: false,
          isTop: true,
        },
        {
          rectX: 0,
          rectY: temp.height - cornerSize,
          isLeft: true,
          isTop: false,
        },
        {
          rectX: temp.width - cornerSize,
          rectY: temp.height - cornerSize,
          isLeft: false,
          isTop: false,
        },
      ] as const;

      cornerConfigs.forEach((config) => {
        const { rectX, rectY, isLeft, isTop } = config;
        const imageData = tempCtx.getImageData(
          rectX,
          rectY,
          cornerSize,
          cornerSize,
        ).data;
        let shouldFill = false;

        for (let i = 0; i < imageData.length; i += 4) {
          const r = imageData[i];
          const g = imageData[i + 1];
          const b = imageData[i + 2];
          const a = imageData[i + 3];
          if (fillIfLight(r, g, b, a)) {
            shouldFill = true;
            break;
          }
        }

        if (shouldFill) {
          const sampleX = isLeft ? sampleInset : temp.width - sampleInset - 10;
          const sampleY = isTop ? sampleInset : temp.height - sampleInset - 10;
          const avgColor = averageColor(sampleX, sampleY, 10, 10);
          const localCenterX = isLeft
            ? cornerRadiusPx
            : cornerSize - cornerRadiusPx;
          const localCenterY = isTop
            ? cornerRadiusPx
            : cornerSize - cornerRadiusPx;

          const cornerCanvas = document.createElement("canvas");
          cornerCanvas.width = cornerSize;
          cornerCanvas.height = cornerSize;
          const cornerCtx = cornerCanvas.getContext("2d")!;

          cornerCtx.fillStyle = avgColor;
          cornerCtx.fillRect(0, 0, cornerSize, cornerSize);

          // Remove the rounded corner portion from the fill without touching the source image
          cornerCtx.save();
          cornerCtx.globalCompositeOperation = "destination-out";
          const cutRadiusPx = Math.max(1, cornerRadiusPx - cornerOverlapPx);
          cornerCtx.beginPath();
          cornerCtx.arc(
            localCenterX,
            localCenterY,
            cutRadiusPx,
            0,
            Math.PI * 2,
          );
          cornerCtx.closePath();
          cornerCtx.fill();
          cornerCtx.restore();

          tempCtx.drawImage(cornerCanvas, rectX, rectY);
        }
      });

      if (darkenEdges) {
        const cardData = tempCtx.getImageData(
          0,
          0,
          targetCardWidth,
          targetCardHeight,
        );
        darkenEdgePixels(
          cardData.data,
          targetCardWidth,
          targetCardHeight,
          getEdgeBandPx(mmToPixels),
          blackThreshold,
        );
        tempCtx.putImageData(cardData, 0, 0);
      }

      const edgeData = tempCtx.getImageData(0, 0, 1, targetCardHeight).data;
      let blackCount = 0;

      for (let i = 0; i < targetCardHeight; i++) {
        const r = edgeData[i * 4];
        const g = edgeData[i * 4 + 1];
        const b = edgeData[i * 4 + 2];
        if (r < blackThreshold && g < blackThreshold && b < blackThreshold) {
          blackCount++;
        }
      }

      const isMostlyBlack = blackCount / targetCardHeight > blackToleranceRatio;

      const scaledImg = new Image();
      scaledImg.onload = settleOnThrow(() => {
        ctx.drawImage(scaledImg, bleed, bleed);

        if (isMostlyBlack) {
          const slice = 8;
          // Edges
          ctx.drawImage(
            scaledImg,
            0,
            0,
            slice,
            targetCardHeight,
            0,
            bleed,
            bleed,
            targetCardHeight,
          ); // L
          ctx.drawImage(
            scaledImg,
            targetCardWidth - slice,
            0,
            slice,
            targetCardHeight,
            targetCardWidth + bleed,
            bleed,
            bleed,
            targetCardHeight,
          ); // R
          ctx.drawImage(
            scaledImg,
            0,
            0,
            targetCardWidth,
            slice,
            bleed,
            0,
            targetCardWidth,
            bleed,
          ); // T
          ctx.drawImage(
            scaledImg,
            0,
            targetCardHeight - slice,
            targetCardWidth,
            slice,
            bleed,
            targetCardHeight + bleed,
            targetCardWidth,
            bleed,
          ); // B

          // Corners
          ctx.drawImage(scaledImg, 0, 0, slice, slice, 0, 0, bleed, bleed); // TL
          ctx.drawImage(
            scaledImg,
            targetCardWidth - slice,
            0,
            slice,
            slice,
            targetCardWidth + bleed,
            0,
            bleed,
            bleed,
          ); // TR
          ctx.drawImage(
            scaledImg,
            0,
            targetCardHeight - slice,
            slice,
            slice,
            0,
            targetCardHeight + bleed,
            bleed,
            bleed,
          ); // BL
          ctx.drawImage(
            scaledImg,
            targetCardWidth - slice,
            targetCardHeight - slice,
            slice,
            slice,
            targetCardWidth + bleed,
            targetCardHeight + bleed,
            bleed,
            bleed,
          ); // BR
        } else {
          // Overscan by 4 pixels to blend extension into original image
          const overscan = 4;

          // Left edge - mirror and blend
          ctx.save();
          ctx.scale(-1, 1);
          ctx.drawImage(
            scaledImg,
            overscan,
            0,
            bleed + overscan,
            targetCardHeight,
            -bleed - overscan,
            bleed,
            bleed + overscan,
            targetCardHeight,
          );
          ctx.restore();

          // Right edge - mirror and blend
          ctx.save();
          ctx.scale(-1, 1);
          ctx.drawImage(
            scaledImg,
            targetCardWidth - bleed - overscan * 2,
            0,
            bleed + overscan,
            targetCardHeight,
            -finalWidth,
            bleed,
            bleed + overscan,
            targetCardHeight,
          );
          ctx.restore();

          // Top edge - mirror and blend
          ctx.save();
          ctx.scale(1, -1);
          ctx.drawImage(
            scaledImg,
            0,
            overscan,
            targetCardWidth,
            bleed + overscan,
            bleed,
            -bleed - overscan,
            targetCardWidth,
            bleed + overscan,
          );
          ctx.restore();

          // Bottom edge - mirror and blend
          ctx.save();
          ctx.scale(1, -1);
          ctx.drawImage(
            scaledImg,
            0,
            targetCardHeight - bleed - overscan * 2,
            targetCardWidth,
            bleed + overscan,
            bleed,
            -finalHeight,
            targetCardWidth,
            bleed + overscan,
          );
          ctx.restore();

          // Corners - mirror and blend
          ctx.save();
          ctx.scale(-1, -1);
          ctx.drawImage(
            scaledImg,
            overscan,
            overscan,
            bleed + overscan,
            bleed + overscan,
            -bleed - overscan,
            -bleed - overscan,
            bleed + overscan,
            bleed + overscan,
          );
          ctx.restore();

          ctx.save();
          ctx.scale(-1, -1);
          ctx.drawImage(
            scaledImg,
            targetCardWidth - bleed - overscan,
            overscan,
            bleed + overscan,
            bleed + overscan,
            -finalWidth,
            -bleed - overscan,
            bleed + overscan,
            bleed + overscan,
          );
          ctx.restore();

          ctx.save();
          ctx.scale(-1, -1);
          ctx.drawImage(
            scaledImg,
            overscan,
            targetCardHeight - bleed - overscan,
            bleed + overscan,
            bleed + overscan,
            -bleed - overscan,
            -finalHeight,
            bleed + overscan,
            bleed + overscan,
          );
          ctx.restore();

          ctx.save();
          ctx.scale(-1, -1);
          ctx.drawImage(
            scaledImg,
            targetCardWidth - bleed - overscan,
            targetCardHeight - bleed - overscan,
            bleed + overscan,
            bleed + overscan,
            -finalWidth,
            -finalHeight,
            bleed + overscan,
            bleed + overscan,
          );
          ctx.restore();
        }

        canvas.toBlob((blob) => {
          URL.revokeObjectURL(url);
          resolve(blob ?? src);
        }, mimeType);
      });

      scaledImg.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Failed to load the scaled image for bleed"));
      };
      scaledImg.src = temp.toDataURL(mimeType);
    });

    img.src = url;
  });
}
