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
    expect(echo.isEcho("1:0", "is it")).toBe(true);
    at(1.5);
    expect(echo.isEcho("1:0", "is it on the second")).toBe(true);
    // A word the recognizer got wrong still leaves an echo.
    at(3);
    expect(
      echo.isEcho("1:0", "is it on the second flour or the third floor"),
    ).toBe(true);
  });

  test("keeps an echo's late final result an echo after the line ends", () => {
    const { echo, at } = guard();
    echo.speaking(LINE);
    at(0.5);
    expect(echo.isEcho("1:0", "is it on")).toBe(true);
    at(3);
    echo.stopped();

    at(3.8);
    expect(
      echo.isEcho("1:0", "is it on the second floor or the third floor"),
    ).toBe(true);
  });

  test("takes an echo whose first result comes just after the line for an echo", () => {
    const { echo, at } = guard();
    echo.speaking("Which office is it in?");
    at(1.5);
    echo.stopped();

    at(2.2);
    expect(echo.isEcho("1:0", "Which office is it in")).toBe(true);
  });

  test("lets a short answer in WorkBot's words through just after the line", () => {
    const { echo, at } = guard();
    echo.speaking(LINE);
    at(3);
    echo.stopped();

    at(3.5);
    expect(echo.isEcho("1:0", "the second floor")).toBe(false);
    // Long after the line, nothing is an echo.
    at(6);
    expect(
      echo.isEcho("1:1", "is it on the second floor or the third floor"),
    ).toBe(false);
  });

  test("keeps a segment's echo an echo when WorkBot moves on to its next line", () => {
    const { echo, at } = guard();
    echo.speaking("Which office is it in?");
    at(0.8);
    expect(echo.isEcho("1:0", "which office")).toBe(true);
    at(1.5);
    echo.stopped();
    // The caller typed an answer, and WorkBot asks its next question.
    at(2);
    echo.speaking("Can people print somewhere else?");

    at(2.3);
    expect(echo.isEcho("1:0", "Which office is it in")).toBe(true);
  });

  test("lets the caller cut in with WorkBot's own words before WorkBot says them", () => {
    const { echo, at } = guard();
    echo.speaking(LINE);

    at(0.6);
    expect(echo.isEcho("1:0", "the second floor")).toBe(false);
  });

  test("never takes a segment that began before or after the line for an echo", () => {
    const { echo, at } = guard();
    // The caller was still speaking when WorkBot began.
    expect(echo.isEcho("1:0", "it's on")).toBe(false);
    echo.speaking(LINE);
    at(1);
    expect(echo.isEcho("1:0", "it's on the second floor")).toBe(false);
    at(3);
    echo.stopped();

    // An answer after the question uses its words, and is the caller's.
    at(4);
    expect(echo.isEcho("1:1", "the second floor")).toBe(false);
  });
});
