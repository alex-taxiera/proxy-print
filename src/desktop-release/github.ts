/**
 * The desktop app release the Install App dialog offers, from GitHub's REST
 * API. The API allows cross-origin requests, so the browser asks it directly.
 */
import * as Sentry from "@sentry/react";
import { z } from "zod";

const REPO = "alex-taxiera/proxy-print";

export const RELEASES_URL = `https://github.com/${REPO}/releases`;
const RELEASES_API_URL = `https://api.github.com/repos/${REPO}/releases`;

/**
 * The pre-release `desktop-release.yml` rebuilds from trunk on every merge.
 * Keep the two in step.
 */
export const BETA_TAG = "desktop-beta";

/**
 * The dev site and branch previews offer the trunk beta, so installers can be
 * tried before they ship. Production, and any build that doesn't say where it
 * runs (self-hosting), only offer full releases.
 */
const OFFERS_BETA =
  import.meta.env.DEV ||
  import.meta.env.VITE_SENTRY_ENV === "staging" ||
  import.meta.env.VITE_SENTRY_ENV === "preview";

const releaseAssetSchema = z.object({
  name: z.string(),
  /** Bytes. */
  size: z.number(),
  browser_download_url: z.string(),
});

const releaseSchema = z.object({
  tag_name: z.string(),
  name: z.string().nullable(),
  prerelease: z.boolean(),
  html_url: z.string(),
  assets: z.array(releaseAssetSchema),
});

export type ReleaseAsset = z.infer<typeof releaseAssetSchema>;
export type Release = z.infer<typeof releaseSchema>;

/** `null` when GitHub has no such release. */
async function getRelease(url: string): Promise<Release | null> {
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`GitHub answered ${response.status}.`);
  }
  return releaseSchema.parse(await response.json());
}

/**
 * The trunk beta where one is offered and exists, otherwise the latest full
 * release. Resolves to `null` when there is neither; rejects when GitHub can't
 * be reached or answers with something other than a release.
 */
export const fetchDesktopRelease = ({
  beta = OFFERS_BETA,
}: { beta?: boolean } = {}): Promise<Release | null> =>
  Sentry.startSpan(
    {
      name: "desktop-release.fetch",
      op: "http.client",
      attributes: { "release.beta": beta },
    },
    async () =>
      (beta
        ? await getRelease(`${RELEASES_API_URL}/tags/${BETA_TAG}`)
        : null) ?? getRelease(`${RELEASES_API_URL}/latest`),
  );
