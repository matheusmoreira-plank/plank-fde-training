import { llmsText } from "@/llms";

// /llms.txt, prerendered from src/site.ts (src/llms.ts).
export function GET() {
  return new Response(llmsText(), {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
