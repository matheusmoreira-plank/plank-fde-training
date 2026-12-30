import { APICallError, RetryError } from "ai";
import { NonRetriableError } from "inngest";
import { NotAWordDocument } from "@/lib/docx";
import { DocumentTooLong } from "@/lib/extract";

// Ends a run at once on an error no retry can fix (Day 33), such as a PDF
// the provider rejects as malformed, so it reaches the dead letters after
// one attempt; anything else is thrown on, for the engine to retry with
// its backoff. A provider's error says itself whether a retry can help
// (isRetryable: a 429, a 5xx or no connection), and the AI SDK's own
// retries end in a RetryError that carries the last one.
export function notRetryable(error: unknown): boolean {
  if (error instanceof NotAWordDocument || error instanceof DocumentTooLong) {
    return true;
  }
  const last = RetryError.isInstance(error) ? error.lastError : error;
  return APICallError.isInstance(last) && !last.isRetryable;
}

export async function failFast<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (notRetryable(error)) {
      throw new NonRetriableError(
        error instanceof Error ? error.message : String(error),
        { cause: error },
      );
    }
    throw error;
  }
}
