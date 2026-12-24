// Field-level scoring for the extraction eval (cli/extract-eval.ts): whether
// an extracted value matches the one a person wrote down. It is code-based
// grading, the fastest and steadiest kind, and lenient where a person would
// be:
//
// - A string is right when the expected text appears in the extracted one,
//   ignoring case and spacing, so "Dana Ortiz" matches "Dana Ortiz
//   <dana@…>". An expected empty string wants an empty one, since every text
//   contains it.
// - A number is right when it is equal, to the cent.
// - A boolean is right when it is the same boolean, as an invoice's `paid`.
// - A list is right when every expected item matches one extracted item, and
//   an expected empty list wants an empty one.
// - An object is right when every expected field is.

function plain(text: string): string {
  return text.toLowerCase().replace(/\s+/g, "");
}

export function same(expected: unknown, actual: unknown): boolean {
  if (expected === null) return actual === null;
  if (typeof expected === "string") {
    if (typeof actual !== "string") return false;
    const wanted = plain(expected);
    if (wanted === "") return plain(actual) === "";
    return plain(actual).includes(wanted);
  }
  if (typeof expected === "number") {
    return typeof actual === "number" && Math.abs(actual - expected) < 0.005;
  }
  if (typeof expected === "boolean") return actual === expected;
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return false;
    if (expected.length === 0) return actual.length === 0;
    return expected.every((item) => actual.some((found) => same(item, found)));
  }
  if (typeof expected === "object") {
    if (typeof actual !== "object" || actual === null) return false;
    return Object.entries(expected).every(([key, value]) =>
      same(value, (actual as Record<string, unknown>)[key]),
    );
  }
  return false;
}
