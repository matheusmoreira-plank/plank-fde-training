import { FiledAt } from "@/components/molecules/filed-at";
import {
  RecordingQuestion,
  type RecordingQuestionState,
} from "@/components/molecules/recording-question";
import {
  FileUpload,
  type FileUploadState,
} from "@/components/molecules/file-upload";
import { clock } from "@/lib/clock";
import type { Recording } from "@/lib/recording-model";

export type RequestRecordingsProps = {
  recordings: readonly Recording[];
  // Reads an uploaded recording and saves it on the request.
  attach: (
    state: FileUploadState,
    formData: FormData,
  ) => Promise<FileUploadState>;
  // Answers a question about the recording with the id it's bound to.
  ask: (
    recordingId: string,
    state: RecordingQuestionState,
    formData: FormData,
  ) => Promise<RecordingQuestionState>;
  limitBytes: number;
};

// A timeline line, "0:00-0:15: A person sits at a desk.", with its span apart.
function span(line: string): { when: string; what: string } {
  const match = /^(\S+-\S+): (.*)$/.exec(line);
  return match ? { when: match[1], what: match[2] } : { when: "", what: line };
}

// The request page's Recordings section: each recording's length, when
// WorkBot read it, its timeline and a question box, and the button that
// attaches another. Only the frame notes and the timeline are kept.
export function RequestRecordings({
  recordings,
  attach,
  ask,
  limitBytes,
}: RequestRecordingsProps) {
  return (
    <section
      aria-labelledby="recordings"
      className="flex flex-col gap-4 border-t pt-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="recordings" className="text-lg font-semibold tracking-tight">
            Recordings
          </h2>
          <p className="max-w-prose text-sm text-muted-foreground">
            WorkBot looks at a frame every 2 seconds, writes a timeline, and
            answers questions from what it saw. It keeps its notes, not the
            video, and doesn&apos;t hear the sound.
          </p>
        </div>
        <FileUpload
          action={attach}
          name="recording"
          accept="video/*"
          label="Attach a recording"
          busy="Reading the recording…"
          limitBytes={limitBytes}
        />
      </div>
      {recordings.length === 0 ? (
        <p className="text-muted-foreground">No recordings yet.</p>
      ) : (
        <ul className="flex flex-col gap-6">
          {recordings.map((recording) => (
            <li key={recording.id} className="flex flex-col gap-3">
              <div>
                <h3 className="font-medium break-words">{recording.name}</h3>
                <p className="text-sm text-muted-foreground">
                  {clock(recording.seconds)} · read{" "}
                  <FiledAt createdAt={recording.createdAt} /> UTC
                </p>
              </div>
              <ol aria-label="Timeline" className="flex flex-col gap-1 text-sm">
                {recording.summary
                  .split("\n")
                  .filter(Boolean)
                  .map((line, index) => {
                    const { when, what } = span(line);
                    return (
                      <li key={index}>
                        {when && (
                          <span className="font-mono text-muted-foreground">
                            {when}{" "}
                          </span>
                        )}
                        {what}
                      </li>
                    );
                  })}
              </ol>
              <RecordingQuestion action={ask.bind(null, recording.id)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
