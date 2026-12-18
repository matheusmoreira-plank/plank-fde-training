import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { StatusActions } from "@/components/organisms/status-actions";
import type { Status } from "@/lib/request-model";

const noop = async () => {};

test.each([
  ["open", ["Mark in progress", "Mark done"]],
  ["in_progress", ["Mark open", "Mark done"]],
  ["done", ["Mark open", "Mark in progress"]],
] as [Status, string[]][])(
  "for a request that is %s, renders one button per other status",
  (status, labels) => {
    const html = renderToStaticMarkup(
      <StatusActions
        id="0b6c3f4e-9f0a-4c56-8b1e-7a2d1c9e5f30"
        status={status}
        action={noop}
      />,
    );

    expect(html.match(/<form/g)).toHaveLength(1);
    const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map(
      ([, label]) => label,
    );
    expect(buttons).toEqual(labels);
  },
);
