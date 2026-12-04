type MentionProfile = {
  profession: string | null;
  city: string | null;
  title: string | null;
  company: string | null;
};

/**
 * Second line of a row in the @-tag list: "profession · city". Members who
 * filled in neither keep the older "title · company" line. All four fields
 * are already shown to approved members on the People pages.
 */
export function mentionDetail(profile: MentionProfile): string {
  const join = (...parts: (string | null)[]) => parts.filter(Boolean).join(" · ");
  return join(profile.profession, profile.city) || join(profile.title, profile.company);
}
