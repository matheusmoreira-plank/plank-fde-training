// Times as a timeline reads them, for recordings (src/lib/video.ts) and the
// pages that show them.

// m:ss.
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

// m:ss, with tenths when the time falls between seconds, such as 0:00.5, so
// frames taken every half second keep their own times.
export function stamp(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10));
  const whole = Math.floor(tenths / 10);
  const minutes = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
  return tenths % 10 ? `${minutes}.${tenths % 10}` : minutes;
}
