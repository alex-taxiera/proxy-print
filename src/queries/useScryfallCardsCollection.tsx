import type { ScryfallCard, ScryfallError } from "@scryfall/api-types";
import { useMutation, UseMutationOptions } from "@tanstack/react-query";

import { scryfallClient } from "./scryfallClient";

const SCRYFALL_API_URL = "https://api.scryfall.com";

export const getScryfallQueryKey = () => ["scryfall"] as const;

export const getScryfallCardsQueryKey = () =>
  [...getScryfallQueryKey(), "cards"] as const;

export const getScryfallCardsCollectionQueryKey = () =>
  [...getScryfallCardsQueryKey(), "collection"] as const;

export type ScryfallCardsCollectionIdentifier =
  | {
      name: string;
      set?: string;
    }
  | {
      set: string;
      collector_number: string;
    };

export type UseScryfallCardsCollectionOptions = Omit<
  UseMutationOptions<
    Map<ScryfallCardsCollectionIdentifier, ScryfallCard.Any>,
    ScryfallError,
    ScryfallCardsCollectionIdentifier[]
  >,
  "mutationKey" | "mutationFn"
>;

type ScryfallCollectionResponse = {
  not_found?: ScryfallCardsCollectionIdentifier[];
  data?: ScryfallCard.Any[];
};

/**
 * Look up a batch of identifiers (75 at most) and map each found one to its
 * card. Scryfall returns found cards in request order, minus the misses.
 */
export const fetchScryfallCardsCollection = async (
  identifiers: ScryfallCardsCollectionIdentifier[],
) => {
  const response = await scryfallClient.post(
    `${SCRYFALL_API_URL}/cards/collection`,
    { identifiers },
  );
  if (!response.ok) {
    // Scryfall error bodies are { object: "error", details: "..." }.
    const body = (await response.json().catch(() => null)) as {
      details?: string;
    } | null;
    throw new Error(
      `Scryfall couldn't look up the cards (${response.status})${
        body?.details ? `: ${body.details}` : ""
      }`,
    );
  }

  const results = (await response.json()) as ScryfallCollectionResponse;
  const notFound = results.not_found ?? [];
  const data = results.data ?? [];

  const map = new Map<ScryfallCardsCollectionIdentifier, ScryfallCard.Any>();
  let resultIndex = 0;
  for (let i = 0; i < identifiers.length; i++) {
    // check if it was not found
    const isFound = !notFound.some(
      (item) => JSON.stringify(item) === JSON.stringify(identifiers[i]),
    );

    if (isFound && resultIndex < data.length) {
      map.set(identifiers[i], data[resultIndex]);
      resultIndex++;
    }
  }

  return map;
};

export const useScryfallCardsCollection = (
  options?: UseScryfallCardsCollectionOptions,
) => {
  return useMutation<
    Map<ScryfallCardsCollectionIdentifier, ScryfallCard.Any>,
    ScryfallError,
    ScryfallCardsCollectionIdentifier[]
  >({
    ...options,
    mutationKey: getScryfallCardsCollectionQueryKey(),
    mutationFn: fetchScryfallCardsCollection,
  });
};
