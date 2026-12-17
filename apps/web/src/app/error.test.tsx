import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import ErrorPage from "@/app/error";

const retry = () => {};

test("offers to try again and shows the digest, never the message", () => {
  const error = Object.assign(new Error("connect ECONNREFUSED 10.0.0.5"), {
    digest: "1919412820",
  });

  const html = renderToStaticMarkup(<ErrorPage error={error} retry={retry} />);

  expect(html).toContain("<h1");
  expect(html).toContain("Something went wrong");
  expect(html).toMatch(/<button[^>]*>Try again<\/button>/);
  expect(html).toContain("<code");
  expect(html).toContain("1919412820");
  expect(html).not.toContain("ECONNREFUSED");
});

test("leaves the code out when the error has no digest", () => {
  const html = renderToStaticMarkup(
    <ErrorPage error="not an Error" retry={retry} />,
  );

  expect(html).toContain("Something went wrong");
  expect(html).not.toContain("<code");
});
