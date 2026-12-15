// What a member.profile_update audit row carries when a member saves their
// own profile. Pure: no database, so the unit lane can test it.
//
// The row names the fields that changed. It never holds their old or new
// values (decision of 2026-12-15): name, phone, city and bio are personal
// data and stay out of audit_log. Tag ids are not personal data, and knowing
// which tags a save added or removed is the reason this row exists, so those
// are kept.
//
// Admin edits write the same action name with an empty detail
// (lib/admin/mutations.ts adminUpdateMemberProfile). Tell the two apart by
// actor: a member's own save has actor_id equal to subject_id.

export type ProfileChangeDetail = {
  /** Names of the fields that changed, in the order the caller lists them. */
  changedFields?: string[];
  /** Expertise tag ids, present only when the set changed. */
  tags?: { added: string[]; removed: string[] };
};

/**
 * What one profile save changed, in the shape audit_log.detail stores.
 *
 * Only the keys present in `after` are compared. A caller that does not send
 * a field (the registration evidence form sends no linkedinUrl) leaves the
 * stored value alone, so that field must not show up as a change.
 *
 * The values are compared here and go no further: the result holds field
 * names and tag ids only.
 *
 * Returns null when the save changed nothing, so the caller writes no row.
 */
export function profileChangeDetail(
  before: Record<string, string | null | undefined>,
  after: Record<string, string | undefined>,
  tags?: { before: readonly string[]; after: readonly string[] },
): ProfileChangeDetail | null {
  const changedFields = Object.entries(after)
    .filter(([field, to]) => to !== undefined && (before[field] ?? "") !== to)
    .map(([field]) => field);

  const was = new Set(tags?.before);
  const now = new Set(tags?.after);
  const added = [...now].filter((id) => !was.has(id)).sort();
  const removed = [...was].filter((id) => !now.has(id)).sort();

  const detail: ProfileChangeDetail = {};
  if (changedFields.length) detail.changedFields = changedFields;
  if (added.length || removed.length) detail.tags = { added, removed };
  return detail.changedFields || detail.tags ? detail : null;
}
