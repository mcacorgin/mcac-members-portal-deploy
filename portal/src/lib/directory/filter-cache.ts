import { revalidateTag } from "next/cache";

// The People filter lists (cities, professions, expertise tags) change only
// when a member's profile, tags or approval status changes, yet four pages
// read them. They are cached across requests for five minutes under this tag
// (lib/directory/queries.ts). Every viewer allowed to see them sees the same
// lists, and the member-access check runs before the cache is read.
export const DIRECTORY_FILTERS_TAG = "directory-filters";
export const DIRECTORY_FILTERS_REVALIDATE_SECONDS = 300;

/** Call after a committed change to profiles.city/profession, member_tags,
 * expertise_tags or users.status, so the next page read is fresh. */
export function directoryFiltersChanged(): void {
  try {
    revalidateTag(DIRECTORY_FILTERS_TAG, { expire: 0 });
  } catch {
    // Outside a Next request (CLI scripts) there is no cache to clear. The
    // five-minute revalidate brings the lists up to date on its own.
  }
}
