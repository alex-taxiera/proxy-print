// Read by vite.config.ts at build time, so keep it free of browser and app
// imports.

/** Prefix for every release name. Sentry releases are org-wide. */
export const SENTRY_RELEASE_PACKAGE = "proxy-print";

export interface SentryReleaseInput {
  /** The `package.json` version. The release workflow bumps it before tagging. */
  version: string;
  /** The commit being built, if known. */
  sha?: string;
  /** Whether this build is for a release tag (`v*`). */
  isReleaseTag: boolean;
}

/**
 * Names the Sentry release for a build in Sentry's semver format
 * (`package@version`), so Sentry orders releases by version and an issue
 * resolved in one only reopens for events from a newer one.
 *
 * A tagged build is the release itself: `proxy-print@2.4.3`. Any other build
 * (staging, previews, the desktop beta, local builds) holds changes headed for
 * the next release, so it is named as a pre-release of the next patch:
 * `proxy-print@2.4.4-dev+abc1234`. That sorts after the release it was built
 * on and before the next one, whichever part of the version that bumps.
 */
export function sentryReleaseName({
  version,
  sha,
  isReleaseTag,
}: SentryReleaseInput): string {
  if (isReleaseTag) return `${SENTRY_RELEASE_PACKAGE}@${version}`;

  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  const next = match
    ? `${match[1]}.${match[2]}.${Number(match[3]) + 1}`
    : version;
  const build = sha ? `+${sha.slice(0, 7)}` : "";
  return `${SENTRY_RELEASE_PACKAGE}@${next}-dev${build}`;
}
