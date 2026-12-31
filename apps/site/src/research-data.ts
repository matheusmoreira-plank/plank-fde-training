import {
  confidenceOf,
  dossier,
  findingConfidence,
  weakestFinding,
} from "@/research";

// The dossier as its dataset (/research/dossier.json): what the page shows,
// with each confidence computed, so a reader of the data gets the labels
// and the rule behind them.
export function dossierData() {
  return {
    ...dossier,
    confidenceRule:
      "high: 2 independent non-vendor sources, or a survey with a stated method; medium: one credible non-vendor source; low: only vendors' claims. A claim resting only on search excerpts is held to medium at most. A finding takes its weakest claim's label.",
    weakestFinding: weakestFinding()?.id ?? null,
    findings: dossier.findings.map((finding) => ({
      ...finding,
      confidence: findingConfidence(finding),
    })),
    claims: dossier.claims.map((claim) => ({
      ...claim,
      confidence: confidenceOf(claim),
    })),
  };
}
