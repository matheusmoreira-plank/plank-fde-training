"use client";

import { type Reopening, reopeningSocket } from "@/lib/socket";
import { cn } from "cn";
import { Mic, PhoneOff } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useReducer, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/atoms/alert";
import { Badge } from "@/components/atoms/badge";
import { Button } from "@/components/atoms/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/atoms/card";
import { Input } from "@/components/atoms/input";
import { Waveform } from "@/components/molecules/waveform";
import { type CallerInput, callerInput } from "@/lib/caller-input";
import { TEAM_LABELS, type WorkRequest } from "@/lib/request-model";
import {
  type Listener,
  type Speaker,
  webSpeechListener,
  webSpeechSpeaker,
} from "@/lib/speech";
import { IDLE, next, type VoiceState } from "@/lib/voice-model";

const STATUS: Record<VoiceState, string> = {
  idle: "Not in a call",
  listening: "Listening",
  thinking: "Thinking…",
  speaking: "Speaking",
};

type Speech = { listener?: Listener; speaker?: Speaker };

// The voice line: a call with WorkBot, which asks a question or two and then
// files the caller's request. The call's rules are the reducer in
// src/lib/voice-model.ts; this component follows its state. It listens for
// the whole call, so the caller can cut in. While thinking, it asks
// /api/voice for WorkBot's line, and while speaking, it speaks it. When the
// caller cuts in, the state leaves speaking early, and the effect's cleanup
// cancels the speech. What the caller says reaches the reducer through
// src/lib/caller-input.ts, which drops WorkBot's own echo and speech heard
// while it thinks, and sends the turn once the caller pauses. The text field
// feeds the same reducer, for a browser with no speech services, a refused
// microphone, or a caller who'd rather type.
export function VoiceLine({
  realtimeUrl,
}: {
  // The realtime server's address (src/lib/realtime.ts), where the call
  // publishes its turns and hears the team's notes; none publishes nothing.
  realtimeUrl?: string;
} = {}) {
  const [voice, dispatch] = useReducer(next, IDLE);
  // The live call's room on the realtime server, and what the team said
  // into it.
  const room = useRef<{ socket: Reopening; published: number } | null>(null);
  const [notes, setNotes] = useState<{ by?: string; text: string }[]>([]);
  const [stream, setStream] = useState<MediaStream | null>(null);
  // The request the call filed. Once it is set, WorkBot's line is the
  // filing line, and the call ends after it.
  const [filed, setFiled] = useState<WorkRequest | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  // The browser's services exist only in the browser, so they're looked up
  // when the first call starts.
  const speech = useRef<Speech | null>(null);
  const microphone = useRef<MediaStream | null>(null);
  const input = useRef<CallerInput | null>(null);
  // Numbers each call, and names the one in progress (0 when none is), so
  // a microphone that opens after its call ended is closed, and a filing
  // that finishes after its call ended still shows.
  const calls = useRef(0);
  const live = useRef(0);

  const release = () => {
    live.current = 0;
    room.current?.socket.close();
    room.current = null;
    input.current?.cancel();
    speech.current?.listener?.stop();
    speech.current?.speaker?.stop();
    microphone.current?.getTracks().forEach((track) => track.stop());
    microphone.current = null;
  };

  const end = () => {
    release();
    setStream(null);
    dispatch({ type: "stop" });
  };

  // A call left open when the page goes stops its microphone.
  useEffect(() => release, []);

  const start = () => {
    speech.current ??= {
      listener: webSpeechListener(),
      speaker: webSpeechSpeaker(),
    };
    setFiled(null);
    setProblem(null);
    setNotes([]);
    if (realtimeUrl) {
      // A room named by an id only this page holds, made here rather than
      // while rendering; the socket reopens at the same address, so a
      // reconnecting call stays one call.
      const socket = reopeningSocket(
        `${realtimeUrl}/?room=${encodeURIComponent(crypto.randomUUID())}`,
        {
          message(data) {
            try {
              const frame = JSON.parse(data) as {
                kind?: string;
                by?: string;
                text?: string;
              };
              if (frame.kind === "note" && frame.text) {
                const text = frame.text;
                setNotes((previous) => [...previous, { by: frame.by, text }]);
              }
            } catch {
              // Not a frame.
            }
          },
        },
      );
      room.current = { socket, published: 0 };
    }
    const call = ++calls.current;
    live.current = call;
    const caller = callerInput(dispatch);
    input.current = caller;
    dispatch({ type: "start" });
    const { listener } = speech.current;
    if (!listener) {
      setProblem(
        "This browser has no speech recognition, so type what you'd say.",
      );
      return;
    }
    listener.start(
      (text, final, segment) => caller.heard(text, final, segment),
      (reason) =>
        setProblem(
          reason === "not-allowed" || reason === "service-not-allowed"
            ? "The microphone is off for this page, so type what you'd say instead."
            : `Speech recognition stopped (${reason}), so type what you'd say instead.`,
        ),
    );
    navigator.mediaDevices
      ?.getUserMedia({ audio: true })
      .then((opened) => {
        if (call !== live.current) {
          opened.getTracks().forEach((track) => track.stop());
          return;
        }
        microphone.current = opened;
        setStream(opened);
      })
      .catch(() => {});
  };

  // Each turn is published to the call's room, once, for the team watching;
  // a turn said while the socket reopens goes out when it is back.
  useEffect(() => {
    const live = room.current;
    if (!live) return;
    for (const turn of voice.turns.slice(live.published)) {
      live.socket.send(
        JSON.stringify({ kind: "turn", from: turn.role, text: turn.text }),
      );
    }
    live.published = voice.turns.length;
  }, [voice.turns]);

  // While thinking, WorkBot's next line comes from the server. A call that
  // stops meanwhile drops the answer, but not a request the turn filed: the
  // server filed it all the same, so its card shows, unless a new call has
  // started.
  useEffect(() => {
    if (voice.state !== "thinking") return;
    // A call that filed its request never asks again: another turn would
    // file it twice. The listener stops and the form locks at the filing, so
    // this is a last guard.
    if (filed) return;
    // The turn is sent, so words the caller says from now until WorkBot
    // answers are dropped, rather than held for a turn of their own.
    const caller = input.current;
    caller?.thinking(true);
    const call = calls.current;
    let current = true;
    void (async () => {
      try {
        const response = await fetch("/api/voice", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ turns: voice.turns }),
        });
        const body = (await response.json()) as {
          say?: string;
          error?: string;
          request?: WorkRequest | null;
        };
        if (response.ok && body.request && call === calls.current) {
          setFiled(body.request);
          if (!current) {
            setProblem(
              "The call ended while WorkBot was filing, so here is the request it filed.",
            );
          }
        }
        if (!current) return;
        if (!response.ok || !body.say) {
          throw new Error(body.error ?? `WorkBot answered ${response.status}.`);
        }
        // Once the request is filed, the call takes no more words: another
        // turn would file it twice.
        if (body.request) {
          speech.current?.listener?.stop();
          caller?.cancel();
        }
        dispatch({ type: "reply", text: body.say });
      } catch (cause) {
        if (!current) return;
        setProblem(
          `WorkBot couldn't answer: ${cause instanceof Error ? cause.message : String(cause)}`,
        );
        end();
      }
    })();
    return () => {
      current = false;
      caller?.thinking(false);
    };
    // end changes identity on each render, but only the state and the turns
    // decide when to ask.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice.state, voice.turns]);

  // While speaking, WorkBot says its last line. Leaving speaking early, as
  // when the caller cuts in, cancels it, and the current flag keeps the
  // cut-off line's end from moving a state that has moved on.
  useEffect(() => {
    if (voice.state !== "speaking") return;
    const line = voice.turns.at(-1)?.text ?? "";
    const speaker = speech.current?.speaker;
    const caller = input.current;
    let current = true;
    if (speaker) caller?.speaking(line);
    void (speaker ? speaker.speak(line) : Promise.resolve()).then(() => {
      // A cut-off line can settle after the next one began; its cleanup
      // already told the guard it stopped.
      if (!current) return;
      caller?.stopped();
      if (filed) end();
      else dispatch({ type: "spoken" });
    });
    return () => {
      current = false;
      caller?.stopped();
      speaker?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice.state, voice.turns, filed]);

  const send = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = typed.trim();
    if (!text || !input.current) return;
    // Typed words end the turn at once, with any speech held for it.
    input.current.typed(text);
    setTyped("");
  };

  const inCall = voice.state !== "idle";
  const canType =
    !filed && (voice.state === "listening" || voice.state === "speaking");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Badge
          variant={inCall ? "default" : "secondary"}
          aria-live="polite"
          className={cn(voice.state === "thinking" && "animate-pulse")}
        >
          {STATUS[voice.state]}
        </Badge>
        {inCall ? (
          <Button variant="outline" onClick={end}>
            <PhoneOff aria-hidden />
            End the call
          </Button>
        ) : (
          <Button onClick={start}>
            <Mic aria-hidden />
            Start the call
          </Button>
        )}
      </div>

      <Waveform
        stream={voice.state === "listening" ? stream : null}
        className="rounded-lg border bg-muted/40"
      />

      {problem && (
        <Alert>
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}

      {notes.length > 0 && (
        <ul aria-label="From the team" className="flex flex-col gap-2">
          {notes.map((note, index) => (
            <li key={index} className="rounded-lg border px-3 py-2 text-sm">
              <span className="font-medium">
                {note.by ? `${note.by}, from the team` : "From the team"}:
              </span>{" "}
              {note.text}
            </li>
          ))}
        </ul>
      )}

      <ol aria-label="Transcript" className="flex flex-col gap-3">
        {voice.turns.map((turn, index) => (
          <li
            key={index}
            className={cn(
              "max-w-[85%] rounded-2xl px-4 py-2 break-words",
              turn.role === "caller"
                ? "self-end bg-primary text-primary-foreground"
                : "self-start bg-muted",
            )}
          >
            <span className="sr-only">
              {turn.role === "caller" ? "You: " : "WorkBot: "}
            </span>
            {turn.text}
          </li>
        ))}
        {voice.interim && (
          <li className="max-w-[85%] self-end rounded-2xl border px-4 py-2 break-words text-muted-foreground italic">
            {voice.interim}
          </li>
        )}
      </ol>

      {filed && (
        <Card>
          <CardHeader>
            <CardTitle>Filed for the {TEAM_LABELS[filed.team]} team</CardTitle>
          </CardHeader>
          <CardContent>
            <Link
              href={`/requests/${filed.id}`}
              className="font-medium underline-offset-4 hover:underline"
            >
              {filed.title}
            </Link>
          </CardContent>
        </Card>
      )}

      <form onSubmit={send} className="flex gap-2">
        <Input
          aria-label="Type what you'd say"
          placeholder={
            inCall ? "Or type what you'd say" : "Start the call to talk or type"
          }
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          disabled={!canType}
          maxLength={2_000}
        />
        <Button type="submit" variant="outline" disabled={!canType}>
          Send
        </Button>
      </form>
    </div>
  );
}
