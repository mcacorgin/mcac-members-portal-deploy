// Corpus-derived community vocabulary (2026-07-28 WhatsApp analysis; see
// docs/superpowers/specs/2026-07-28-search-discovery-upgrade-design.md).
// Trigger phrases are lowercase; matching is token/phrase-boundary based.

export const SYNONYMS: Record<string, string[]> = {
  "m&a": ["mergers", "acquisitions", "investment banking"],
  "mna": ["mergers", "acquisitions", "investment banking"],
  "merger": ["m&a", "investment banking"],
  "acquisition": ["m&a", "investment banking"],
  "mandate": ["m&a", "investment banking"],
  "exit": ["m&a"],
  "lawyer": ["advocate", "legal", "litigation"],
  "attorney": ["advocate", "legal"],
  "legal": ["advocate", "litigation"],
  "solicitor": ["advocate", "legal"],
  "gst": ["indirect tax"],
  "fema": ["cross-border", "international tax"],
  "tax": ["gst", "international tax"],
  "valuation": ["due diligence"],
  "due diligence": ["valuation"],
  "dd": ["due diligence", "valuation"],
  "investor": ["private equity", "fundraising"],
  "funding": ["private equity", "fundraising"],
  "fundraise": ["fundraising", "private equity"],
  "pe": ["private equity"],
  "vc": ["private equity", "fundraising"],
  "cs": ["company secretary"],
  "secretarial": ["company secretary"],
  "dpdp": ["data privacy"],
  "privacy": ["data privacy"],
  "hr": ["human resources", "organisation design", "recruitment"],
  "hiring": ["recruitment", "staffing"],
  "rpo": ["recruitment", "staffing"],
  "property": ["real estate"],
  "warehouse": ["real estate", "logistics"],
  "iso": ["certification"],
  "ai": ["automation"],
  "wealth": ["portfolio", "investment advisory"],
  "cfa": ["chartered financial analyst", "wealth management", "portfolio"],
  "chartered financial analyst": ["cfa"],
  // Professional qualifications (client request, 9 Dec 2026). The short form
  // finds the full name and the full name finds the short form, so a member
  // whose job title says "Cost Accountant" shows up under the CMA tag. A
  // trigger matches whole words only, so the plural names of the two
  // institutes need their own entries.
  // shortcut: a short form of three or four letters matches inside a longer
  // word ("acca" in "baccalaureate"), as every term over two letters does;
  // match these as whole words if a member reports a wrong result.
  "cma": [
    "cost accountant",
    "cost & management accountant",
    "cost and management accountant",
    "icwa",
  ],
  "cost accountant": [
    "cma",
    "cost & management accountant",
    "cost and management accountant",
  ],
  "cost & management accountant": [
    "cma",
    "cost accountant",
    "cost and management accountant",
  ],
  "cost and management accountant": [
    "cma",
    "cost accountant",
    "cost & management accountant",
  ],
  "icwa": ["cma", "cost accountant"],
  "acca": ["chartered certified accountant"],
  "chartered certified accountant": ["acca"],
  "association of chartered certified accountants": ["acca"],
  "cpa": ["certified public accountant"],
  // The tag reads "US CPA"; a member's own title usually says just "CPA".
  "us cpa": ["cpa"],
  "certified public accountant": ["cpa"],
  "cima": [
    "chartered institute of management accountants",
    "chartered management accountant",
  ],
  "chartered institute of management accountants": ["cima"],
  "chartered management accountant": ["cima"],
  "msme": ["sme", "business advisory"],
  "sme": ["msme", "business advisory"],
  "erp": ["business analysis", "it advisory"],
  "audit": ["chartered accountant", "chartered accountancy"],
  "ca": ["chartered accountant", "chartered accountancy", "audit"],
  // A "Consultant" title and the "Management Consulting" role tag share no
  // substring, so link the word forms rather than fuzzy-matching stems.
  "consultant": ["consulting", "consultancy"],
  "consulting": ["consultant", "consultancy"],
  "consultancy": ["consultant", "consulting"],
};

const MAX_TERMS = 6;

function normalize(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Token/phrase-boundary containment: trigger must appear as whole tokens. */
function containsPhrase(haystack: string, phrase: string): boolean {
  const tokens = haystack.split(/[^a-z0-9&]+/).filter(Boolean);
  const phraseTokens = phrase.split(/[^a-z0-9&]+/).filter(Boolean);
  for (let i = 0; i + phraseTokens.length <= tokens.length; i++) {
    if (phraseTokens.every((t, j) => tokens[i + j] === t)) return true;
  }
  return false;
}

export function expandQuery(q: string): string[] {
  const original = q.trim();
  if (!original) return [];
  const norm = normalize(original);
  const out: string[] = [original];
  const seen = new Set([norm]);
  for (const [trigger, expansions] of Object.entries(SYNONYMS)) {
    if (out.length >= MAX_TERMS) break;
    if (!containsPhrase(norm, trigger)) continue;
    for (const term of expansions) {
      if (out.length >= MAX_TERMS) break;
      const key = normalize(term);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(term);
    }
  }
  return out;
}
