/**
 * Legacy “skip one revalidate” flag (stream-create). The feed screen consumes it on focus so the
 * boolean does not leak; catalog refresh is pull-to-refresh (or app-open preload), not on focus.
 */

let skipOnce = false;

export function requestSkipNextStreamsFeedRevalidate(): void {
  skipOnce = true;
}

export function consumeSkipNextStreamsFeedRevalidate(): boolean {
  const v = skipOnce;
  skipOnce = false;
  return v;
}

/** After publish, scroll the reels list to the top once the feed regains focus. */
let scrollFeedToTopOnce = false;

export function requestStreamsFeedScrollToTop(): void {
  scrollFeedToTopOnce = true;
}

export function consumeStreamsFeedScrollToTop(): boolean {
  const v = scrollFeedToTopOnce;
  scrollFeedToTopOnce = false;
  return v;
}
