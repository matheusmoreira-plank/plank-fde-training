import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { CalendarDate } from "@/components/molecules/calendar-date";

describe("CalendarDate", () => {
  test("formats a calendar date in a time element", () => {
    expect(renderToStaticMarkup(<CalendarDate date="2026-10-01" />)).toBe(
      '<time dateTime="2026-10-01">1 Oct 2026</time>',
    );
  });

  test("renders a date it can't parse as its raw text", () => {
    expect(() =>
      renderToStaticMarkup(<CalendarDate date="soon" />),
    ).not.toThrow();
    expect(renderToStaticMarkup(<CalendarDate date="soon" />)).toBe("soon");
  });
});
