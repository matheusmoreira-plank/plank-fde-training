import { resolve } from "node:path";
import { config } from "../src/lib/config";
import { modelFor } from "../src/lib/routing";
import {
  askRecording,
  clock,
  DEFAULT_EVERY,
  describeFrames,
  duration,
  extractFrames,
  frameInterval,
  MAX_FRAMES,
  summarize,
} from "../src/lib/video";

// `pnpm video <file> [--every n] [--ask "<question>"]`: reads a recording
// frame by frame on the provider's small model, and prints the frame count
// and the timeline, then the answer to the question. The file's path is read
// from where pnpm was run.

const USAGE = 'Usage: pnpm video <file> [--every n] [--ask "<question>"]';

function parse(args: string[]): { file: string; every: number; ask?: string } {
  let file: string | undefined;
  let every = DEFAULT_EVERY;
  let ask: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--every") {
      every = Number(args[++index]);
      if (!Number.isFinite(every) || every < 0.5 || every > 60) {
        throw new Error(
          `--every takes a number of seconds from 0.5 to 60. ${USAGE}`,
        );
      }
    } else if (arg === "--ask") {
      ask = args[++index];
      if (!ask) throw new Error(`--ask takes a question. ${USAGE}`);
    } else if (!file && !arg.startsWith("--")) {
      file = arg;
    } else {
      throw new Error(`Unexpected "${arg}". ${USAGE}`);
    }
  }
  if (!file) throw new Error(USAGE);
  // pnpm runs the script in apps/web, and says where it was run from.
  return {
    file: resolve(config.callerDir ?? process.cwd(), file),
    every,
    ask,
  };
}

async function main(): Promise<void> {
  const { file, every: asked, ask } = parse(process.argv.slice(2));
  // Both models first, so a route that can't be made fails before any frame
  // is paid for.
  const reader = modelFor("read");
  const summarizer = modelFor("summarize");
  const seconds = await duration(file);
  // A long recording gets a longer interval, so its frames cover all of it.
  const every = frameInterval(seconds, asked);
  const frames = await extractFrames(file, { every });
  console.log(
    `${frames.length} ${frames.length === 1 ? "frame" : "frames"} from ${clock(seconds)} of recording, 1 every ${every} s${every > asked ? `, to cover it all in ${MAX_FRAMES} frames` : ""}.`,
  );
  const scenes = await describeFrames(frames, reader);
  console.log(`\n${await summarize(scenes, summarizer, { seconds })}`);
  if (ask) console.log(`\n${ask}\n${await askRecording(scenes, ask, reader)}`);
}

// tsx runs this file as CommonJS, which has no top-level await.
main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
