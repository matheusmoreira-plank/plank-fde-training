import dossierFile from "@/research.json";

// The research dossier (Day 39): one question about WorkBot's market,
// answered from sources harvested by research agents, each claim with the
// sources that make it and a short quote from each. A claim's confidence
// is computed here from its sources, never typed by hand:
// - high: 2 independent sources, of different publishers and neither a
//   vendor, or a survey with a stated method;
// - medium: one credible source that isn't a vendor;
// - low: only vendors' own claims.
// A claim resting only on search excerpts, from pages that blocked
// automated reading, is held to medium at most. A finding takes the lowest
// confidence of the claims it rests on, and the page names the weakest.

export type SourceKind =
  | "survey"
  | "trade-press"
  | "government"
  | "vendor"
  | "dealer"
  | "association"
  | "other";

export type Source = {
  id: string;
  url: string;
  title: string;
  publisher: string;
  kind: SourceKind;
  method: string | null;
  published: string | null;
  via: "page" | "search-excerpt";
};

export type Claim = {
  id: string;
  part: string;
  claim: string;
  support: { source: string; quote: string }[];
  agreement: "agrees" | "disagrees" | "single";
  note: string;
};

export type Finding = {
  id: string;
  title: string;
  text: string;
  claims: string[];
};

export type Dossier = {
  question: string;
  summary: string;
  published: string;
  updated: string;
  license: string;
  method: string[];
  findings: Finding[];
  sources: Source[];
  claims: Claim[];
};

export const dossier = dossierFile as Dossier;

export type Confidence = "high" | "medium" | "low";

// A publisher's name as one key, so 2 pages of one publisher never count
// as 2 independent sources: what it reports or is hosted by, in brackets
// or after "via", is dropped, and the first 2 words are kept, as "Ardent
// Partners (Payables Place)" and "Ardent Partners" are one. Joining 2
// publishers whose first words match only lowers a label.
export function publisherKey(publisher: string): string {
  return publisher
    .replace(/\s*\(.*?\)/g, "")
    .replace(/,\s*via\b.*$/i, "")
    .toLowerCase()
    .split(/\s+/)
    .slice(0, 2)
    .join(" ");
}
// Whether a survey states its method: a sample, as a number, and no word
// that the method or the sample is missing, as "sample size not stated".
export function statesMethod(method: string | null): boolean {
  return (
    method !== null &&
    /\d/.test(method) &&
    !/\b(not stated|not given|not in the|no further method|not confirmed|unconfirmed)\b/i.test(
      method,
    )
  );
}

const ORDER: Confidence[] = ["low", "medium", "high"];

export function confidenceOf(
  claim: Claim,
  sources = dossier.sources,
): Confidence {
  const cited = claim.support
    .map((each) => sources.find((source) => source.id === each.source))
    .filter((source): source is Source => source !== undefined);
  const credible = cited.filter((source) => source.kind !== "vendor");
  const publishers = new Set(
    credible.map((source) => publisherKey(source.publisher)),
  );
  const surveyed = credible.some(
    (source) => source.kind === "survey" && statesMethod(source.method),
  );
  const label: Confidence =
    publishers.size >= 2 || surveyed
      ? "high"
      : credible.length >= 1
        ? "medium"
        : "low";
  const excerptsOnly =
    cited.length > 0 &&
    cited.every((source) => source.via === "search-excerpt");
  return excerptsOnly && label === "high" ? "medium" : label;
}

export function findingConfidence(
  finding: Finding,
  claims = dossier.claims,
): Confidence {
  const labels = finding.claims
    .map((id) => claims.find((claim) => claim.id === id))
    .filter((claim): claim is Claim => claim !== undefined)
    .map((claim) => confidenceOf(claim));
  if (labels.length === 0) return "low";
  return labels.reduce((low, label) =>
    ORDER.indexOf(label) < ORDER.indexOf(low) ? label : low,
  );
}

// The weakest finding: the lowest confidence, then the fewest sources.
export function weakestFinding(findings = dossier.findings): Finding {
  const sourcesOf = (finding: Finding) =>
    new Set(
      finding.claims.flatMap(
        (id) =>
          dossier.claims
            .find((claim) => claim.id === id)
            ?.support.map((each) => each.source) ?? [],
      ),
    ).size;
  return [...findings].sort(
    (a, b) =>
      ORDER.indexOf(findingConfidence(a)) -
        ORDER.indexOf(findingConfidence(b)) || sourcesOf(a) - sourcesOf(b),
  )[0];
}

export function sourceOf(id: string): Source | undefined {
  return dossier.sources.find((source) => source.id === id);
}
