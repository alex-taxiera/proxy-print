import { getIsImage } from "@/context/ImagesContext";
import { PreviewPage } from "@/hooks/usePreviewData";

export type GeneratePdfState = {
  isRendering: boolean;
  isLoadingProject: boolean;
  isLoadingImages: boolean;
  isResizingCards: boolean;
  pages: PreviewPage[];
};

/**
 * Why the Generate PDF button is disabled, or null when it can be used.
 *
 * Empty slots anywhere on a page are fine: the PDF measures the hidden
 * measurement page, not the cards' images, so only a project with no cards at
 * all has nothing to print.
 */
export const getGeneratePdfBlocker = ({
  isRendering,
  isLoadingProject,
  isLoadingImages,
  isResizingCards,
  pages,
}: GeneratePdfState): string | null => {
  if (isRendering) return "Generating PDF...";
  if (isLoadingProject) return "Loading project...";
  if (isLoadingImages) return "Downloading images...";
  if (isResizingCards) return "Resizing cards...";
  const hasCards = pages.some((page) =>
    page.items.some((item) => getIsImage(item.image)),
  );
  if (!hasCards) return "Add cards to generate a PDF";
  return null;
};
