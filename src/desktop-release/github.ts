/**
 * The latest published release of the desktop app, from GitHub's REST API.
 * The API allows cross-origin requests, so the browser asks it directly.
 */
import * as Sentry from "@sentry/react";
import { z } from "zod";

const REPO = "alex-taxiera/proxy-print";

export const RELEASES_URL = `https://github.com/${REPO}/releases`;
const LATEST_RELEASE_API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;

const releaseAssetSchema = z.object({
  name: z.string(),
  /** Bytes. */
  size: z.number(),
  browser_download_url: z.string(),
});

const releaseSchema = z.object({
  tag_name: z.string(),
  html_url: z.string(),
  assets: z.array(releaseAssetSchema),
});

export type ReleaseAsset = z.infer<typeof releaseAssetSchema>;
export type Release = z.infer<typeof releaseSchema>;

/**
 * Resolves to `null` when nothing has been published yet. Rejects when GitHub
 * can't be reached or answers with something other than a release.
 */
export const fetchLatestRelease = (): Promise<Release | null> =>
  Sentry.startSpan(
    { name: "desktop-release.fetch-latest", op: "http.client" },
    async () => {
      const response = await fetch(LATEST_RELEASE_API_URL, {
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
    },
  );
