import { describe, expect, it } from "vitest";

import { PreviewPage, PreviewPageItem } from "@/hooks/usePreviewData";

import { getGeneratePdfBlocker } from "./generate-pdf-blocker";

const empty = (uuid: string): PreviewPageItem => ({
  image: { uuid, name: "empty" },
  slotId: null,
  face: "front",
});

const card = (uuid: string): PreviewPageItem => ({
  image: { uuid, uri: `https://example.test/${uuid}.png`, name: uuid },
  slotId: uuid,
  face: "front",
});

const page = (items: PreviewPageItem[]): PreviewPage => ({
  items,
  pageType: "front",
  gridColumns: 3,
  insertBoundary: { first: 0, last: items.length - 1 },
});

const idle = {
  isRendering: false,
  isLoadingProject: false,
  isLoadingImages: false,
  isResizingCards: false,
};

describe("getGeneratePdfBlocker", () => {
  it("allows generating when a page's first slot is empty", () => {
    expect(
      getGeneratePdfBlocker({
        ...idle,
        pages: [page([empty("a"), card("b"), card("c")])],
      }),
    ).toBeNull();
  });

  it("allows generating when a whole page is empty but another has cards", () => {
    expect(
      getGeneratePdfBlocker({
        ...idle,
        pages: [page([empty("a"), empty("b")]), page([card("c")])],
      }),
    ).toBeNull();
  });

  it("blocks a project with no cards", () => {
    expect(getGeneratePdfBlocker({ ...idle, pages: [] })).toBe(
      "Add cards to generate a PDF",
    );
    expect(
      getGeneratePdfBlocker({ ...idle, pages: [page([empty("a")])] }),
    ).toBe("Add cards to generate a PDF");
  });

  it("blocks while rendering, loading a project or downloading images", () => {
    const pages = [page([card("a")])];
    expect(getGeneratePdfBlocker({ ...idle, pages, isRendering: true })).toBe(
      "Generating PDF...",
    );
    expect(
      getGeneratePdfBlocker({ ...idle, pages, isLoadingProject: true }),
    ).toBe("Loading project...");
    expect(
      getGeneratePdfBlocker({ ...idle, pages, isLoadingImages: true }),
    ).toBe("Downloading images...");
    expect(
      getGeneratePdfBlocker({ ...idle, pages, isResizingCards: true }),
    ).toBe("Resizing cards...");
  });
});
