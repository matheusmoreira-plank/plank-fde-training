import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { VoiceLine } from "@/components/organisms/voice-line";

test("renders a call not yet started: the status, the start button, a flat waveform and the typing field, disabled", () => {
  const html = renderToStaticMarkup(<VoiceLine />);

  expect(html).toContain("Not in a call");
  expect(html).toMatch(/<button[^>]*>.*Start the call<\/button>/);
  expect(html).not.toContain("End the call");
  expect(html).toContain("<canvas");
  expect(html).toContain('aria-label="Transcript"');
  expect(html).toMatch(
    /<input[^>]*aria-label="Type what you&#x27;d say"[^>]*disabled=""/,
  );
  expect(html).toContain("Start the call to talk or type");
});
