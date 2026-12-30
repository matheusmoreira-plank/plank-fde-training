"use server";

import { redirect } from "next/navigation";
import type { FileUploadState } from "@/components/molecules/file-upload";
import type { SheetQuestionState } from "@/components/organisms/sheet-question";
import { actingAs } from "@/lib/acting";
import { requireUser } from "@/lib/auth";
import { config } from "@/lib/config";
import { documentName } from "@/lib/documents";
import { formatOf, XLSX } from "@/lib/files";
import { ModelSetupError, modelFor } from "@/lib/routing";
import { settings } from "@/lib/settings";
import { MAX_QUESTION } from "@/lib/sheet-model";
import { ask } from "@/lib/sheet-questions";
import { readSheet, saveSheet, SheetError, sheetBytes } from "@/lib/sheets";
import { TENANTS } from "@/lib/trace-model";
import { withTrace } from "@/lib/tracing";

// Keeps an Excel workbook as a sheet, for an agent: its type is read from
// its bytes, its first worksheet read into typed columns with its totals
// checked, and the sheet's page opens.
export async function uploadSheet(
  _state: FileUploadState,
  formData: FormData,
): Promise<FileUploadState> {
  const user = await requireUser("agent", "/admin/sheets");
  const file = formData.get("sheet");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Choose an Excel workbook (.xlsx) to upload." };
  }
  const name = documentName(file.name);
  if (file.size > config.uploadLimitBytes) {
    return {
      error: `${name} is over ${config.uploadLimitBytes / 1_000_000} MB, the most WorkBot reads here.`,
    };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (formatOf(bytes) !== XLSX) {
    return {
      error: `${name} isn't an Excel workbook (.xlsx), by its bytes. Documents go to /requests/new.`,
    };
  }
  let saved: Awaited<ReturnType<typeof saveSheet>>;
  try {
    saved = await saveSheet({
      name,
      bytes,
      sheet: await readSheet(bytes),
      uploader: user.name,
    });
  } catch (cause) {
    if (cause instanceof SheetError)
      return { error: `${name}: ${cause.message}` };
    throw cause;
  }
  redirect(`/admin/sheets/${saved.id}`);
}

// Answers a question about a sheet, for a viewer: the sheet is read again
// from its file into a sandbox of its own, and the model queries it on the
// analyze task's route, as the person asking.
export async function askSheet(
  id: string,
  _state: SheetQuestionState,
  formData: FormData,
): Promise<SheetQuestionState> {
  const user = await requireUser("viewer", `/admin/sheets/${id}`);
  const question = String(formData.get("question") ?? "").trim();
  if (!question) return { error: "Ask a question about the sheet." };
  if (question.length > MAX_QUESTION) {
    return {
      question,
      error: `Ask in up to ${MAX_QUESTION} characters; this is ${question.length}.`,
    };
  }
  const bytes = await sheetBytes(id);
  if (!bytes) {
    return {
      question,
      error: `This sheet is gone, past its ${settings().retention.sheets} days.`,
    };
  }
  try {
    const sheet = await readSheet(bytes);
    const answer = await withTrace(
      { tenant: TENANTS.admin, name: "sheets/ask" },
      () =>
        actingAs(
          user.role,
          () => ask(sheet, question, modelFor("analyze")),
          user.id,
        ),
    );
    return { question, answer: answer.answer, queries: answer.queries };
  } catch (cause) {
    if (cause instanceof ModelSetupError)
      return { question, error: cause.message };
    return {
      question,
      error: `WorkBot couldn't answer: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }
}
