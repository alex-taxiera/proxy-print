import * as Sentry from "@sentry/react";
import { useQueryClient } from "@tanstack/react-query";
import { useContext } from "react";

import { toaster } from "@/components/ui/toaster";

import {
  getIsLocalImage,
  Image as ImageType,
  ImagesContext,
  PossiblyEmptyImage,
  getIsEmptyImage,
} from "@/context/ImagesContext";
import {
  getQueryDataForImage,
  getQueryKeyForImage,
  ImageQueryData,
} from "@/queries/images";
import { selectActiveBasePdf, useSettingsStore } from "@/store/settingsStore";
import { APP_OUTDATED_MESSAGE, checkAppVersion } from "@/utils/app-outdated";
import { cardImageError } from "@/utils/card-image-error";
import { invertHexColor } from "@/utils/invert-hex-color";
import { isOutOfMemoryError } from "@/utils/is-out-of-memory-error";
import { buildPdfManifest } from "@/utils/pdf-manifest/schema";
import { createPdfSink, type PdfSink } from "@/utils/pdf-output";
import { PdfUserError } from "@/utils/pdf-user-error";
import { workerStartError } from "@/utils/pdf-worker-start-error";
import { coveringWidthMm } from "@/utils/print-margin";
import { progressEvents } from "@/utils/progress-events";
import PdfWorker from "@/workers/pdf-worker?worker";

import { useCardPositionMeta } from "./useCardClassNames";
import { usePreviewData } from "./usePreviewData";

const doTimeout = (fn: () => void, timeout?: number) => {
  if (window.requestIdleCallback) {
    window.requestIdleCallback(fn, { timeout });
  } else {
    setTimeout(fn, timeout);
  }
};

/** The site was deployed again while this page was open; a reload fixes it. */
class AppOutdatedError extends PdfUserError {
  name = "AppOutdatedError";
}

const toError = (error: unknown, fallback: string): Error =>
  error instanceof Error
    ? error
    : new Error(typeof error === "string" && error ? error : fallback, {
        cause: error,
      });

const getImageName = (image: ImageType) =>
  "name" in image ? image.name : image.file.name;

/**
 * Encode a canvas as raw bytes. A data URL holds the same image as base64
 * text, a third bigger, and the worker had to decode it into yet another copy.
 */
const encodeCanvas = (
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          // toBlob gives null when it can't allocate the encoded image.
          reject(new Error("Encoding a card image ran out of memory"));
          return;
        }
        blob
          .arrayBuffer()
          .then((buffer) => resolve(new Uint8Array(buffer)), reject);
      },
      mimeType,
      quality,
    );
  });

/** Positions can land a hair below zero from sub-pixel layout. */
const POSITION_EPSILON = 0.01;

/**
 * How many times a page's worker may be started before giving up, whether it
 * failed to start or came back with an empty page.
 */
const MAX_WORKER_STARTS = 2;
const WORKER_RETRY_DELAY_MS = 1000;

/** How many times a card's image may be decoded before giving up. */
const MAX_IMAGE_DECODES = 2;

/** Decode `src` into a fresh image element; rejects if the browser can't. */
const decodeImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The browser couldn't decode it"));
    img.src = src;
  });

export const useGeneratePdf = (
  contentRef: React.RefObject<HTMLElement | null>,
) => {
  const queryClient = useQueryClient();
  const settings = useSettingsStore((s) => s.settings);
  const activeBasePdf = useSettingsStore(selectActiveBasePdf);
  const basePdfBytes = activeBasePdf?.bytes ?? null;
  const basePdfPageCount = activeBasePdf?.pageCount ?? 1;
  const { sortedSlots, setIsRendering } = useContext(ImagesContext);
  const defaultCardBack = useSettingsStore((s) => s.defaultCardBack);
  const { pages, cardsPerPage } = usePreviewData();
  const cardPositionMeta = useCardPositionMeta();

  const generatePdf = () =>
    new Promise<void>((resolve, reject) => {
      const liveWorkers = new Set<Worker>();
      // Whether any worker in this export has loaded its script, which
      // proves the worker script loads here (see `workerStartError`).
      let aWorkerStarted = false;
      // Created once generation starts; it holds the pages until they're saved.
      let sink: PdfSink | null = null;

      // Settle exactly once, and always leave the UI usable.
      let settled = false;
      const finish = () => {
        console.timeEnd("save");
        setIsRendering(false);
        progressEvents.emit("complete");
      };
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        liveWorkers.forEach((worker) => worker.terminate());
        liveWorkers.clear();
        sink?.cancel();
        finish();
        reject(
          isOutOfMemoryError(error)
            ? new PdfUserError(
                "Your browser ran out of memory building this PDF. Lower Max DPI, turn on JPG conversion, or print fewer pages at once.",
                { cause: error },
              )
            : toError(error, "PDF generation failed"),
        );
      };
      // The user called it off (cancelled the save dialog): nothing to report.
      const stop = () => {
        if (settled) return;
        settled = true;
        liveWorkers.forEach((worker) => worker.terminate());
        liveWorkers.clear();
        sink?.cancel();
        finish();
        resolve();
      };

      // read settings
      const pageHeight = Number(settings.pageHeight);
      const pageWidth = Number(settings.pageWidth);
      const guideBorderWidth = Number(settings.guidesThickness);
      const bleedEdgeWidth = Number(settings.bleedEdge);
      const guideColor = settings.guidesColor;
      const invertedGuideColor = invertHexColor(settings.guidesColor);
      const unit = settings.unit;
      const guidesThickness = guideBorderWidth;
      const guidesAtBleedEdge = settings.guidesAtBleedEdge;
      const guideLength = Number(settings.guideLength);
      const pdfName = `${settings.filename}.pdf`;
      const extendedGuidesOnly = settings.extendedGuidesOnly;
      const backPagesShowGuides = settings.backPagesShowGuides;
      const cardHeight = Number(settings.cardHeight);
      const cardWidth = Number(settings.cardWidth);
      const maxDpi = Number(settings.maxDpi);
      const convertToJpg = settings.convertToJpg;
      const jpgQuality = Number(settings.jpgQuality);

      // Measure the hidden reference page once, up front. Generation takes a
      // while, and the preview's zoom, scroll and current page all move this
      // page; measuring card by card would mix a stale page rect with fresh
      // card rects and misplace cards.
      const referencePage =
        contentRef.current?.querySelector<HTMLElement>(".page");
      const referenceCards = referencePage
        ? Array.from(referencePage.querySelectorAll<HTMLElement>(".card"))
        : [];
      const referenceImageContainer =
        referenceCards[0]?.querySelector<HTMLElement>(".image-container");
      if (!referencePage || !referenceImageContainer) {
        fail(
          new PdfUserError(
            "The print preview isn't ready yet. Wait a moment and try again.",
          ),
        );
        return;
      }

      const referencePageRect = referencePage.getBoundingClientRect();
      const imageContainerRect =
        referenceImageContainer.getBoundingClientRect();
      const containerWidth = imageContainerRect.width;
      const containerHeight = imageContainerRect.height;

      const scaleX = pageWidth / referencePageRect.width;
      const scaleY = pageHeight / referencePageRect.height;
      const pdfGuideBorderWidth = guideBorderWidth * scaleX;

      // Card positions in page units, relative to the page's top-left corner.
      const cardOffsets = referenceCards.map((card) => {
        const cardRect = card.getBoundingClientRect();
        return {
          pdfX: (cardRect.left - referencePageRect.left) * scaleX,
          pdfY: (cardRect.top - referencePageRect.top) * scaleY,
        };
      });

      if (
        cardOffsets.some(
          ({ pdfX, pdfY }) =>
            pdfX < -POSITION_EPSILON || pdfY < -POSITION_EPSILON,
        )
      ) {
        fail(
          new PdfUserError(
            "The cards don't fit on the page. Reduce the bleed, the gaps between cards, or the number of rows or columns.",
          ),
        );
        return;
      }

      // Compute crop fractions analytically in mm-space.
      // The <img> covers the card and its margin, so it is imgWidthMm wide
      // (see coveringWidthMm) at its natural aspect ratio.
      // So rendered img height in px = imgWidth_px × (naturalH_px / naturalW_px).
      // Crop fraction for width:  containerWidthMm / imgWidthMm × naturalW_px
      // Crop fraction for height: containerHeightMm / rendered_imgHeight_px × naturalH_px
      //                         = containerHeightMm / (imgWidthMm × naturalH/naturalW) × naturalH_px
      //                         = containerHeightMm / imgWidthMm × naturalW_px   ← naturalH cancels!
      // Both sourceWidth and sourceHeight divide by imgWidthMm and multiply by naturalWidth.
      const imageContainerBufferMm = guideBorderWidth;

      // Build per-page image assignments; each entry carries the full image object
      const assignments: PossiblyEmptyImage[][] = pages.map((page) =>
        page.items.map((item) => item.image),
      );

      let progress = 0;
      // Every slot, empty or not, is counted once when processed and once
      // when the worker has added it to its page.
      const totalProgressAmount =
        assignments.reduce((total, cards) => total + cards.length, 0) * 2;
      const numberOfPages = pages.length;
      const maxWorkers = Math.min(Math.floor(numberOfPages / 2) || 1, 34);
      const cardsDone = new Map<number, number>();
      // Cards handed to each worker, to take back off the progress if it's replaced.
      const cardsSent = new Map<Worker, number>();
      let pagesDone = 0;

      const loadImageData = async (image: ImageType) => {
        const queryKey = getQueryKeyForImage(image);
        return (
          queryClient.getQueryData<ImageQueryData>(queryKey) ??
          // Not loaded yet, or its download failed earlier: try once more.
          (await queryClient.fetchQuery(getQueryDataForImage(image, settings)))
        );
      };

      const processCard = async ({
        image,
        relativeIndex,
        effectiveBleedEdgeWidth,
      }: {
        image: PossiblyEmptyImage;
        relativeIndex: number;
        effectiveBleedEdgeWidth: number;
      }) => {
        const containerWidthMm =
          cardWidth + 2 * effectiveBleedEdgeWidth + imageContainerBufferMm;
        const containerHeightMm =
          cardHeight + 2 * effectiveBleedEdgeWidth + imageContainerBufferMm;
        const physicalCardHeight =
          (cardHeight + 2 * effectiveBleedEdgeWidth + guideBorderWidth) / 25.4;
        const physicalCardWidth =
          (cardWidth + 2 * effectiveBleedEdgeWidth + guideBorderWidth) / 25.4;
        const typedImage: ImageType | undefined = getIsEmptyImage(image)
          ? undefined
          : image;
        console.debug(`Card (rel ${relativeIndex}) processing`);
        const cardOffset = cardOffsets[relativeIndex];
        if (!cardOffset) {
          throw new Error(
            `No measured position for card ${relativeIndex} of ${cardOffsets.length}`,
          );
        }
        const { pdfX, pdfY } = cardOffset;

        let imageBytes: Uint8Array | null = null;
        let downloadableImageData: ImageQueryData | undefined;
        if (typedImage) {
          try {
            downloadableImageData = await loadImageData(typedImage);
          } catch (error) {
            // A local image is made from its file, so one that won't load
            // is a file the browser can't read or decode: say which card.
            // A download that fails is left to report itself.
            if (!getIsLocalImage(typedImage)) throw error;
            throw await cardImageError(
              getImageName(typedImage),
              typedImage.file,
              error,
            );
          }
        }

        const rawMimeType = convertToJpg
          ? "image/jpeg"
          : typedImage && getIsLocalImage(typedImage)
            ? typedImage.file.type
            : (downloadableImageData?.mimeType ?? "image/png");
        // pdf-lib does not support WEBP natively; convert to PNG at the canvas step.
        const mimeType =
          !convertToJpg && rawMimeType === "image/webp"
            ? "image/png"
            : rawMimeType;

        const imgQuality = convertToJpg ? jpgQuality : 1;

        if (typedImage && downloadableImageData) {
          const imageSrc = URL.createObjectURL(downloadableImageData.data);

          // Decoded into an image element to get natural dimensions
          let tempImg: HTMLImageElement | undefined;

          try {
            // A decode fails when the browser is short of memory, as it can
            // be mid-run while other pages are built and merged, even though
            // the image itself is fine. Give it a moment and decode it again
            // before failing the whole PDF over it.
            for (let decode = 1; !tempImg; decode++) {
              try {
                tempImg = await decodeImage(imageSrc);
              } catch (error) {
                if (decode >= MAX_IMAGE_DECODES) {
                  throw await cardImageError(
                    getImageName(typedImage),
                    downloadableImageData.data,
                    error,
                  );
                }
                Sentry.addBreadcrumb({
                  category: "pdf",
                  message: `Couldn't decode card ${relativeIndex}'s image, retrying`,
                  level: "warning",
                });
                await new Promise((resolve) =>
                  setTimeout(resolve, WORKER_RETRY_DELAY_MS),
                );
              }
            }

            const imgWidthMm = coveringWidthMm(
              cardWidth,
              cardHeight,
              tempImg.naturalWidth / tempImg.naturalHeight,
            );
            const sourceWidth =
              (containerWidthMm / imgWidthMm) * tempImg.naturalWidth;
            const sourceHeight =
              (containerHeightMm / imgWidthMm) * tempImg.naturalWidth;
            const sourceX = (tempImg.naturalWidth - sourceWidth) / 2;
            const sourceY = (tempImg.naturalHeight - sourceHeight) / 2;

            // Calculate DPI based on the physical dimensions of the card and the pixel dimensions of the cropped image
            const cardDpi = Math.round(
              Math.sqrt(
                sourceWidth * sourceWidth + sourceHeight * sourceHeight,
              ) /
                Math.sqrt(
                  physicalCardWidth * physicalCardWidth +
                    physicalCardHeight * physicalCardHeight,
                ),
            );

            console.debug("cardDpi", cardDpi);
            // Calculate scale factor based on DPI limit
            const dpiScale = cardDpi > maxDpi ? maxDpi / cardDpi : 1;

            // Apply scaling to target dimensions
            const targetWidth = Math.round(sourceWidth * dpiScale);
            const targetHeight = Math.round(sourceHeight * dpiScale);

            // Log when DPI limiting is applied
            if (dpiScale < 1) {
              console.debug(
                `DPI limiting applied: ${cardDpi} DPI → ${Math.round(cardDpi * dpiScale)} DPI (scale: ${dpiScale.toFixed(3)})`,
              );
            }

            const cropCanvas = document.createElement("canvas");
            const cropCtx = cropCanvas.getContext("2d");

            if (cropCtx) {
              cropCanvas.width = targetWidth;
              cropCanvas.height = targetHeight;

              cropCtx.drawImage(
                tempImg,
                sourceX,
                sourceY,
                sourceWidth,
                sourceHeight,
                0,
                0,
                targetWidth,
                targetHeight,
              );

              try {
                imageBytes = await encodeCanvas(
                  cropCanvas,
                  mimeType,
                  imgQuality,
                );
              } finally {
                // Clear canvas immediately to free memory
                cropCanvas.width = 0;
                cropCanvas.height = 0;
                cropCtx.clearRect(0, 0, 0, 0);
              }
            }
          } finally {
            URL.revokeObjectURL(imageSrc);
            // Clear tempImg reference to help GC
            if (tempImg) {
              tempImg.onload = null;
              tempImg.onerror = null;
              tempImg.src = "";
            }
          }
        }

        console.debug(
          `Card (rel ${relativeIndex}) of ${pages.length * cardsPerPage} processed`,
        );

        const { isFirstRow, isLastRow, isFirstColumn, isLastColumn } =
          cardPositionMeta[relativeIndex];

        return {
          imageBytes,
          mimeType,
          pdfX,
          pdfY,
          containerWidth,
          containerHeight,
          scaleX,
          scaleY,
          cardPosition: {
            isFirstRow,
            isLastRow,
            isFirstColumn,
            isLastColumn,
          },
          guides: guidesThickness
            ? {
                enabled: true,
                thickness: pdfGuideBorderWidth,
                bleedEdgeWidth: effectiveBleedEdgeWidth,
                guideColor,
                invertedGuideColor,
                unit,
                guidesThickness,
                guidesAtBleedEdge,
                extendedGuidesOnly,
                guideLength,
              }
            : null,
        };
      };

      const requestNextCard = (
        data: [PossiblyEmptyImage, Worker],
        cards: [PossiblyEmptyImage, Worker][],
        relativeIndex: number,
        workerInitData?: { basePdfBytes: Uint8Array; basePdfPageIndex: number },
        pageTransformData?: {
          offsetX: number;
          offsetY: number;
          pageRotation: number;
        },
        showGuides?: boolean,
        effectiveBleedEdgeWidth: number = bleedEdgeWidth,
      ) => {
        const [image, worker] = data;
        // A worker that failed to start is replaced; drop its remaining cards.
        if (settled || !liveWorkers.has(worker)) return;

        progressEvents.emit("progress", {
          progress: progress,
          totalProgressAmount,
          phase: "Building PDF",
        });

        processCard({
          image,
          relativeIndex,
          effectiveBleedEdgeWidth,
        })
          .then((card) => {
            if (settled || !liveWorkers.has(worker)) return;
            progress++;
            cardsSent.set(worker, (cardsSent.get(worker) ?? 0) + 1);
            progressEvents.emit("progress", {
              progress: progress,
              totalProgressAmount,
              phase: "Building PDF",
            });
            const cardData =
              showGuides === false ? { ...card, guides: null } : card;
            // Move the bytes rather than copy them: the image is this card's
            // own and the base PDF is this worker's own copy, and nothing
            // here reads either again.
            const transfer = [
              card.imageBytes?.buffer,
              workerInitData?.basePdfBytes.buffer,
            ].filter((buffer): buffer is ArrayBuffer => buffer !== undefined);
            worker.postMessage(
              {
                type: "addImage",
                data: {
                  card: cardData,
                  init: {
                    pageHeight: Number(settings.pageHeight),
                    pageWidth: Number(settings.pageWidth),
                    unit: settings.unit,
                    // Only sent with the first card message; worker ignores init once pdfDoc is set.
                    ...workerInitData,
                    ...pageTransformData,
                  },
                },
              },
              transfer,
            );

            if (cards.length > 0) {
              doTimeout(
                () =>
                  requestNextCard(
                    cards.shift()!,
                    cards,
                    relativeIndex + 1,
                    undefined,
                    pageTransformData,
                    showGuides,
                    effectiveBleedEdgeWidth,
                  ),
                50,
              );
            }
          })
          .catch((error: unknown) => {
            console.error("Error processing card:", error);
            fail(error);
          });
      };

      const savePDF = async (pdfSink: PdfSink) => {
        progressEvents.emit("progress", {
          progress: null,
          totalProgressAmount,
          phase: "Saving PDF",
        });

        const manifest = buildPdfManifest({
          pages,
          sortedSlots,
          defaultCardBack,
          cardSizeMm: { w: cardWidth, h: cardHeight },
        });

        try {
          await pdfSink.finish({
            manifest,
            fileName: pdfName,
            pageCount: numberOfPages,
            onProgress: (written, total) => {
              if (settled) return;
              progressEvents.emit("progress", {
                progress: written,
                totalProgressAmount: total,
                phase: "Saving PDF",
              });
            },
          });
          console.debug("done!");
          Sentry.addBreadcrumb({
            category: "pdf",
            message: "PDF generation complete",
            level: "info",
          });
          if (settled) return;
          settled = true;
          finish();
          resolve();
        } catch (error) {
          console.error("Error merging PDFs", error);
          fail(error);
        }
      };

      const startNextWorker = (pdfSink: PdfSink) => {
        const pageCards = assignments.shift()!;
        startWorker(pdfSink, pageCards, numberOfPages - assignments.length, 1);
      };

      const startWorker = (
        pdfSink: PdfSink,
        pageCards: PossiblyEmptyImage[],
        workerIndex: number,
        attempt: number,
      ) => {
        if (settled) return;
        const cards = [...pageCards];
        const cardCount = cards.length;
        const worker = new PdfWorker({ name: `PDF Worker ${workerIndex}` });
        liveWorkers.add(worker);
        let heardFrom = false;

        // set up handlers
        worker.onmessage = (
          e: MessageEvent<{
            type: string;
            success: boolean;
            error?: string;
            errorStack?: string;
            bytes?: Uint8Array<ArrayBuffer>;
            event?: string;
          }>,
        ) => {
          if (settled) return;
          aWorkerStarted = true;
          // Sent as soon as the script runs, before this worker has any
          // work. Only work answered counts as hearing from it, so a worker
          // that dies before its first card is still given another start.
          if (e.data.type === "ready") return;
          heardFrom = true;
          switch (e.data.type) {
            case "cardProcessed": {
              progress++;
              cardsDone.set(workerIndex, (cardsDone.get(workerIndex) || 0) + 1);

              console.debug(
                `PDF Worker ${workerIndex}: card ${cardsDone.get(
                  workerIndex,
                )} of ${cardCount} processed`,
              );

              progressEvents.emit("progress", {
                progress: progress,
                totalProgressAmount,
                phase: "Building PDF",
              });

              const done = cardsDone.get(workerIndex) === cardCount;
              if (done) {
                worker.postMessage({
                  type: "save",
                });
              }
              break;
            }
            case "save": {
              console.debug(
                `PDF Worker ${workerIndex}: saved pdf size ${
                  e.data.bytes?.byteLength
                }`,
              );
              worker.terminate();
              liveWorkers.delete(worker);
              if (!e.data.bytes) {
                fail(new Error(`PDF Worker ${workerIndex} returned no page`));
                break;
              }
              // A built page is never 0 bytes. An empty one means the browser
              // couldn't hold it (Safari does this when memory runs low).
              // The worker that built it is gone now, and its memory with it,
              // so build the page once more before calling it out of memory.
              if (e.data.bytes.byteLength === 0) {
                if (attempt < MAX_WORKER_STARTS) {
                  progress -=
                    (cardsSent.get(worker) ?? 0) +
                    (cardsDone.get(workerIndex) ?? 0);
                  cardsSent.delete(worker);
                  cardsDone.delete(workerIndex);
                  Sentry.addBreadcrumb({
                    category: "pdf",
                    message: `PDF Worker ${workerIndex} returned an empty page, retrying`,
                    level: "warning",
                  });
                  setTimeout(
                    () =>
                      startWorker(pdfSink, pageCards, workerIndex, attempt + 1),
                    WORKER_RETRY_DELAY_MS,
                  );
                  break;
                }
                fail(
                  new Error(
                    `PDF Worker ${workerIndex} returned an empty page: the browser ran out of memory`,
                  ),
                );
                break;
              }
              if (assignments.length > 0) {
                startNextWorker(pdfSink);
              }
              // Worker indexes count from 1; pages from 0.
              pdfSink.addPage(workerIndex - 1, e.data.bytes).catch(fail);
              pagesDone++;

              if (pagesDone === numberOfPages) {
                // done, moving to save logic
                void Sentry.startSpan(
                  {
                    name: "savePDF",
                    op: "pdf.save",
                    attributes: {
                      numberOfPages,
                      cardsPerPage,
                    },
                  },
                  async () => {
                    await savePDF(pdfSink);
                  },
                );
              }
              break;
            }
            case "error":
              fail(
                new Error(`PDF error during ${e.data.event}: ${e.data.error}`, {
                  cause: e.data.errorStack,
                }),
              );
              break;
          }
        };

        worker.onerror = (e) => {
          if (settled || !liveWorkers.has(worker)) return;
          console.error("Worker error:", e.error ?? e.message);
          // An error with no message from a worker that hasn't answered yet
          // means it never started: its script didn't load, or the browser
          // couldn't spare a thread. A script error always has a message
          // (though Safari gives one for a script that came back as HTML).
          // Workers start mid-run as others finish, so give the page another
          // worker rather than throw away the pages already built.
          const failedToStart = !heardFrom && !e.message;
          if (failedToStart) {
            worker.terminate();
            liveWorkers.delete(worker);
            progress -= cardsSent.get(worker) ?? 0;
            cardsSent.delete(worker);
            // A page left open across a deploy asks for a worker script the
            // site no longer has, which no retry can fix.
            void checkAppVersion().then((status) => {
              if (status === "outdated") {
                fail(new AppOutdatedError(APP_OUTDATED_MESSAGE));
              } else if (attempt < MAX_WORKER_STARTS) {
                Sentry.addBreadcrumb({
                  category: "pdf",
                  message: `PDF Worker ${workerIndex} failed to start, retrying`,
                  level: "warning",
                });
                setTimeout(
                  () =>
                    startWorker(pdfSink, pageCards, workerIndex, attempt + 1),
                  WORKER_RETRY_DELAY_MS,
                );
              } else {
                fail(
                  workerStartError(workerIndex, {
                    anotherWorkerStarted: aWorkerStarted,
                    offline: status === "unreachable",
                  }),
                );
              }
            });
            return;
          }
          // A worker ErrorEvent often carries no error object (a failed
          // module load, say), so never reject with that undefined.
          const crash =
            e.error instanceof Error
              ? e.error
              : new Error(
                  `PDF Worker ${workerIndex} crashed: ${e.message || "unknown error"}`,
                );
          if (!heardFrom) {
            // Safari runs the index.html a deploy leaves in place of an old
            // worker script, and reports "SyntaxError: Unexpected token '<'"
            // where other browsers report a start with no message. Rule out
            // a page left open across a deploy before calling it a crash.
            void checkAppVersion().then((status) =>
              fail(
                status === "outdated"
                  ? new AppOutdatedError(APP_OUTDATED_MESSAGE)
                  : crash,
              ),
            );
            return;
          }
          fail(crash);
        };

        // start the worker
        const basePdfPageIndex = basePdfBytes
          ? (workerIndex - 1) % basePdfPageCount
          : undefined;

        const pageType = pages[workerIndex - 1]?.pageType;
        const isBack = pageType === "back";
        const pageTransformData = {
          offsetX: Number(isBack ? settings.backOffsetX : settings.offsetX),
          offsetY: Number(isBack ? settings.backOffsetY : settings.offsetY),
          pageRotation: Number(
            isBack ? settings.backPageRotation : settings.pageRotation,
          ),
        };
        const showGuides = isBack ? backPagesShowGuides : true;
        const pageBleedEdgeWidth =
          isBack && settings.useBackBleedEdge
            ? Number(settings.backBleedEdge)
            : bleedEdgeWidth;

        doTimeout(() => {
          requestNextCard(
            [cards.shift()!, worker],
            cards.map((card) => [card, worker] as [PossiblyEmptyImage, Worker]),
            0,
            basePdfBytes !== null && basePdfPageIndex !== undefined
              ? { basePdfBytes: basePdfBytes.slice(), basePdfPageIndex }
              : undefined,
            pageTransformData,
            showGuides,
            pageBleedEdgeWidth,
          );
        });
      };

      // Finally start the process
      progressEvents.emit("progress", {
        progress: progress,
        totalProgressAmount,
        phase: "Building PDF",
      });

      try {
        // Still in the click: on the web this opens the save picker, which
        // the browser only allows while the click counts as user activation.
        const pdfSink = createPdfSink(pdfName);
        sink = pdfSink;
        void pdfSink.opened?.then((opened) => {
          if (!opened) stop();
        });
        for (let i = 0; i < maxWorkers; i++) {
          startNextWorker(pdfSink);
        }
      } catch (error) {
        fail(error);
      }
    });

  return () =>
    Sentry.startSpan(
      {
        name: "generatePdf",
        op: "pdf.generate",
        attributes: {
          numberOfPages: pages.length,
          cardsPerPage,
        },
      },
      generatePdf,
    ).catch((error: unknown) => {
      const isUserError = error instanceof PdfUserError;
      if (!isUserError) {
        Sentry.captureException(error);
      }
      toaster.create({
        type: "error",
        title: "Couldn't generate the PDF",
        description:
          error instanceof Error ? error.message : "Something went wrong.",
        ...(error instanceof AppOutdatedError && {
          duration: Infinity,
          action: { label: "Reload", onClick: () => location.reload() },
        }),
      });
    });
};
