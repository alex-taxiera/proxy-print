import { create } from "zustand";

/** Whether cards are still to be drawn again for a changed card size. */
export const useCardSizeRedrawStore = create<{ isRedrawing: boolean }>(() => ({
  isRedrawing: false,
}));
