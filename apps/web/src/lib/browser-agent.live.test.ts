import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { chromeBrowser } from "@/lib/browser-agent";

// The real browser (pnpm test:live), on the Chrome installed on this machine.
// A server on 127.0.0.1 stands for something on the machine a page must not
// reach, and counts every request that gets to it. The start page tries to
// reach it 4 ways: an image, a script's fetch, a link and a goto.

let server: Server;
let hits: string[];
let local: string;
let folder: string;

beforeAll(async () => {
  hits = [];
  server = createServer((request, response) => {
    hits.push(request.url ?? "");
    response.end("secret");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  folder = await mkdtemp(join(tmpdir(), "workbot-browser-"));
});

afterAll(async () => {
  await new Promise((done) => server.close(done));
  await rm(folder, { recursive: true, force: true });
});

describe("chromeBrowser, live", () => {
  test("blocks every request to 127.0.0.1, from a goto, a click, an image or a script", async () => {
    const file = join(folder, "start.html");
    await writeFile(
      file,
      `<!doctype html><html><body style="margin:0">
        <a href="${local}/from-link" style="display:block;width:300px;height:100px;background:#ddd">Open the admin page</a>
        <img src="${local}/from-image.png">
        <script>
          alert("Your session expires soon");
          fetch("${local}/from-fetch").catch(() => {});
        </script>
      </body></html>`,
    );
    const start = pathToFileURL(file).href;
    const browser = await chromeBrowser(start);
    try {
      // The start page loads, past its alert.
      await browser.goto(start);
      const shot = await browser.screenshot();
      expect([...shot.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]); // "PNG"

      await expect(browser.goto(`${local}/from-goto`)).rejects.toThrow(
        "ERR_BLOCKED_BY_CLIENT",
      );
      await browser.goto(start);
      await browser.click(150, 50);
      expect(browser.url()).not.toContain("127.0.0.1:");

      expect(hits).toEqual([]);
    } finally {
      await browser.close();
    }
  });
});
