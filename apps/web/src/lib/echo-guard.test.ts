import { describe, expect, test } from "vitest";
import { echoGuard } from "@/lib/echo-guard";

const LINE = "Is it on the second floor or the third floor?";

// A guard on a clock the test moves, in seconds.
function guard() {
  let time = 0;
  const echo = echoGuard(() => time * 1000);
  return { echo, at: (seconds: number) => (time = seconds) };
}

describe("echoGuard", () => {
  test("takes WorkBot's line, heard back while it speaks, for an echo", () => {
    const { echo, at } = guard();
    echo.speaking(LINE);

    at(0.5);
    expect(echo.isEcho("1:0", "is it", false)).toBe(true);
    at(1.5);
    expect(echo.isEcho("1:0", "is it on the second", false)).toBe(true);
    // A word the recognizer got wrong still leaves an echo.
    at(3);
    expect(
      echo.isEcho("1:0", "is it on the second flour or the third floor", true),
    ).toBe(true);
  });

  test("keeps an echo's late final result an echo after the line ends", () => {
    const { echo, at } = guard();
    echo.speaking(LINE);
    at(0.5);
    expect(echo.isEcho("1:0", "is it on", false)).toBe(true);
    at(3);
    echo.stopped();

    at(3.8);
    expect(
      echo.isEcho("1:0", "is it on the second floor or the third floor", true),
    ).toBe(true);
  });

  test("takes an echo whose first result comes just after the line for an echo", () => {
    const { echo, at } = guard();
    echo.speaking("Which office is it in?");
    at(1.5);
    echo.stopped();

    at(2.2);
    expect(echo.isEcho("1:0", "Which office is it in", true)).toBe(true);
  });

  test("takes an echo the recognizer settles sentence by sentence for an echo", () => {
    const { echo, at } = guard();
    echo.speaking(
      "Thanks, I've noted the jam on the second floor. Which office is it in, and can people print elsewhere?",
    );

    at(3);
    expect(
      echo.isEcho("1:0", "thanks I've noted the jam on the second floor", true),
    ).toBe(true);
    at(6);
    expect(
      echo.isEcho(
        "1:1",
        "which office is it in and can people print elsewhere",
        true,
      ),
    ).toBe(true);
  });

  test("lets a cut-in in WorkBot's words through with its final result", () => {
    const { echo, at } = guard();
    echo.speaking(LINE);
    // The caller says an option WorkBot has already said. While WorkBot
    // speaks, it can't be told from an echo.
    at(2);
    expect(echo.isEcho("1:0", "the second floor", false)).toBe(true);
    at(3);
    echo.stopped();

    // Its final result is too little of the line to be an echo.
    at(3.4);
    expect(echo.isEcho("1:0", "the second floor", true)).toBe(false);
  });

  test("lets the caller cut in with words WorkBot hasn't said yet", () => {
    const { echo, at } = guard();
    echo.speaking(LINE);

    at(0.6);
    expect(echo.isEcho("1:0", "the second floor", false)).toBe(false);
  });

  test("keeps a segment's echo an echo when WorkBot moves on to its next line", () => {
    const { echo, at } = guard();
    echo.speaking("Which office is it in?");
    at(0.8);
    expect(echo.isEcho("1:0", "which office", false)).toBe(true);
    at(1.5);
    echo.stopped();
    // The caller typed an answer, and WorkBot asks its next question.
    at(2);
    echo.speaking("Can people print somewhere else?");

    at(2.3);
    expect(echo.isEcho("1:0", "Which office is it in", true)).toBe(true);
  });

  test("never takes a segment that began before or long after the line for an echo", () => {
    const { echo, at } = guard();
    // The caller was still speaking when WorkBot began.
    expect(echo.isEcho("1:0", "it's on", false)).toBe(false);
    echo.speaking(LINE);
    at(1);
    expect(echo.isEcho("1:0", "it's on the second floor", true)).toBe(false);
    at(3);
    echo.stopped();

    at(6);
    expect(
      echo.isEcho("1:1", "is it on the second floor or the third floor", true),
    ).toBe(false);
  });
});
