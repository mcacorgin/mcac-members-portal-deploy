// Supabase's pooler serves transaction mode on 6543 and session mode on 5432
// (same host and credentials). Transaction mode hangs when postgres.js sends
// several queries on one connection without waiting (supabase/supavisor#1239),
// so a pooler URL on 6543 is moved to 5432. Every other URL is left untouched.
export function sessionModeUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.port !== "6543" ||
    !url.hostname.toLowerCase().replace(/\.$/, "").endsWith(".pooler.supabase.com")
  )
    return raw;
  // Edit only the port at the end of the authority (user:pass@host:port), in
  // place, so the credentials keep their exact encoding.
  const start = raw.indexOf("//") + 2;
  const end = raw.slice(start).search(/[/?#]/);
  const stop = end === -1 ? raw.length : start + end;
  const authority = raw.slice(start, stop).replace(/:0*6543$/, ":5432");
  return raw.slice(0, start) + authority + raw.slice(stop);
}
