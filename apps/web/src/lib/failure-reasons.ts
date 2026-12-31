// Why a document's run failed, in words for the person who handles it
// (Day 37). The operations lead's session met a provider's error,
// "messages.0.content.1.pdf.source.base64.data: The PDF specified was not
// valid.", on both the inbox and the jobs page, and had to guess what to do.
// WorkBot's own errors, such as a document too long, already say it; a
// provider's are matched here by their words, and anything else is left
// as it came, beside the original.

const REASONS: { match: RegExp; reason: string }[] = [
  {
    match: /pdf.*(not valid|invalid|malformed)|(invalid|malformed).*pdf/i,
    reason:
      "The file isn't a PDF the reader can open, so it was never read. Ask the sender for the document again, or upload a good copy on the inbox; sending this one back reads the same file.",
  },
  {
    match: /could not process image|image.*(not valid|invalid|unsupported)/i,
    reason:
      "The image couldn't be read. Ask the sender for a clearer copy, or a PDF, and upload it on the inbox.",
  },
  {
    // By the provider's words or a status code named as one, never a bare
    // number: "500,000 characters" is WorkBot's own error, not an outage.
    match:
      /rate.?limit|overloaded|too many requests|service unavailable|bad gateway|internal server error|(status|http|code)[ :=]*(429|5\d\d)\b/i,
    reason:
      "The model provider was busy or down when it was read. Send it back once the provider answers again; the file itself may be fine.",
  },
];

// The plain reason for an error, or undefined when there is none better
// than the error itself.
export function plainReason(error: string): string | undefined {
  return REASONS.find(({ match }) => match.test(error))?.reason;
}
