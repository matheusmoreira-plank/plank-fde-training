import { dossierData } from "@/research-data";

// /research/dossier.json, prerendered: the dossier as data, each claim and
// finding with the confidence computed from its sources (src/research.ts).
export function GET() {
  return Response.json(dossierData());
}
