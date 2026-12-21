import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { Tabs, TabsList, TabsTrigger } from "@/components/atoms/tabs";

describe("Tabs", () => {
  test("gives Radix the orientation, not only the styling attribute", () => {
    const html = renderToStaticMarkup(
      <Tabs orientation="vertical" defaultValue="teams">
        <TabsList>
          <TabsTrigger value="teams">Teams</TabsTrigger>
        </TabsList>
      </Tabs>,
    );

    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-orientation="vertical"');
  });
});
