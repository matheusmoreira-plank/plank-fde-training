import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { FleetNumbers } from "@/components/organisms/fleet-numbers";

test("shows what merged, how fast, the reverts, the times and the checks", () => {
  const html = renderToStaticMarkup(
    <FleetNumbers
      numbers={{
        at: "2026-12-28T20:00:00.000Z",
        merged: 50,
        total: 50,
        local: 48,
        cloud: 2,
        perHour: 33.4,
        spanMinutes: 90,
        reverts: 2,
        revertRate: 3.8,
        medianMinutes: 71,
        p90Minutes: null,
        reviews: 50,
        fixes: 0,
        checks: 13,
        checksPassed: 11,
      }}
    />,
  );
  expect(html.match(/data-slot="card"/g)).toHaveLength(6);
  expect(html).toMatch(/>Merged<[\s\S]*?>50 of 50<[\s\S]*?>48 local, 2 cloud</);
  expect(html).toMatch(/>Merges an hour<[\s\S]*?>33\.4<[\s\S]*?>over 90 min</);
  expect(html).toMatch(/>Reverts<[\s\S]*?>2<[\s\S]*?>3\.8% of merges</);
  expect(html).toMatch(
    />Brief to merge<[\s\S]*?>71 min<[\s\S]*?>median; p90 —</,
  );
  expect(html).toMatch(/>Checks after a batch<[\s\S]*?>11 of 13</);
});
