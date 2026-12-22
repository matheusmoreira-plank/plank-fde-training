"use client";

import { cn } from "cn";
import { useEffect, useRef } from "react";

const WIDTH = 600;
const HEIGHT = 80;

// The microphone's sound as a moving line, drawn from an AnalyserNode's
// samples on each animation frame. Without a stream it is a flat line. The
// line takes the canvas's text color, so a theme token sets it.
export function Waveform({
  stream,
  className,
}: {
  stream: MediaStream | null;
  className?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    context.lineWidth = 2;
    context.strokeStyle = getComputedStyle(element).color;
    const line = (samples?: Uint8Array) => {
      context.clearRect(0, 0, WIDTH, HEIGHT);
      context.beginPath();
      const count = samples?.length ?? 2;
      for (let index = 0; index < count; index++) {
        // A sample of 128 is silence, the middle of the canvas.
        const level = samples ? samples[index] / 255 : 0.5;
        const x = (index / (count - 1)) * WIDTH;
        const y = level * HEIGHT;
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.stroke();
    };
    if (!stream) {
      line();
      return;
    }

    const audio = new AudioContext();
    const source = audio.createMediaStreamSource(stream);
    const analyser = audio.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    let frame = 0;
    const draw = () => {
      analyser.getByteTimeDomainData(samples);
      line(samples);
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      source.disconnect();
      void audio.close();
    };
  }, [stream]);

  return (
    <canvas
      ref={canvas}
      width={WIDTH}
      height={HEIGHT}
      aria-hidden
      className={cn("h-20 w-full text-primary", className)}
    />
  );
}
