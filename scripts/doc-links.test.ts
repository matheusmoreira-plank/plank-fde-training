import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function markdownFiles(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true })
    .map(String)
    .filter((file) => file.endsWith(".md"))
    .map((file) => path.join(dir, file))
    .sort();
}

// Links inside fenced blocks and inline code are examples, not links.
function withoutCode(markdown: string): string {
  const lines: string[] = [];
  let fence: string | null = null;
  for (const line of markdown.split("\n")) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
        fence = null;
      }
      lines.push("");
    } else if (marker) {
      fence = marker;
      lines.push("");
    } else {
      lines.push(line.replace(/(`+).*?\1/g, ""));
    }
  }
  return lines.join("\n");
}

function relativeTargets(markdown: string): string[] {
  const targets: string[] = [];
  for (const match of withoutCode(markdown).matchAll(/\]\(([^)\s]*)/g)) {
    const target = match[1].replace(/^<|>$/g, "").split("#")[0];
    if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
    targets.push(target);
  }
  return targets;
}

describe("links in the brain and docs", () => {
  it("resolve from the file that holds them", () => {
    const brokenLinks: string[] = [];
    for (const file of [...markdownFiles("brain"), ...markdownFiles("docs")]) {
      const text = readFileSync(path.join(ROOT, file), "utf8");
      for (const target of relativeTargets(text)) {
        const resolved = path.resolve(ROOT, path.dirname(file), target);
        if (!existsSync(resolved)) brokenLinks.push(`${file}: ${target}`);
      }
    }
    expect(brokenLinks).toEqual([]);
  });

  it("skips links in code, http links and anchors", () => {
    const markdown = [
      "[a](https://x.dev/y) [b](#top) [c](mailto:a@b.c)",
      "`[d](missing.md)` and ``[e](missing.md)``",
      "```md",
      "[f](missing.md)",
      "```",
      '[g](real.md#part) [h](<dir/real.md> "title")',
    ].join("\n");
    expect(relativeTargets(markdown)).toEqual(["real.md", "dir/real.md"]);
  });
});
