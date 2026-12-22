import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import { browse, chromeBrowser } from "@/lib/browser-agent";
import { chatModel } from "@/lib/chat";

// The real browser (pnpm test:live), on the Chrome installed on this machine.
// A server on 127.0.0.1 stands for something on the machine a page must not
// reach, and counts every request that gets to it. A second one is a portal
// the browser may start on, which redirects to the first.

let secret: Server;
let portal: Server;
let hits: string[];
// The writes that reached the portal, such as a form's POST.
let writes: string[];
let local: string;
let home: string;
let folder: string;

async function listen(server: Server): Promise<string> {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

beforeAll(async () => {
  secret = createServer((request, response) => {
    hits.push(request.url ?? "");
    response.end("secret");
  });
  portal = createServer((request, response) => {
    if (request.method !== "GET") {
      writes.push(`${request.method} ${request.url}`);
      // A payment address that moved, and sends the write on: a 307 for a
      // POST, and a 301, which keeps a PUT a PUT.
      if (request.url === "/pay-moved") {
        response.writeHead(307, { location: "/pay" }).end();
        return;
      }
      // A slow back end, which answers a write after 1.5 seconds.
      if (request.url === "/pay-slow") {
        setTimeout(() => response.end("Paid."), 1_500);
        return;
      }
      if (request.url === "/put-moved") {
        response.writeHead(301, { location: "/pay" }).end();
        return;
      }
      response.end("Paid.");
      return;
    }
    if (request.url === "/slow") {
      response.setHeader("content-type", "text/html");
      response.end(`<!doctype html><body style="margin:0">
        <button style="width:300px;height:100px" onclick="fetch('/pay-slow', { method: 'POST' }).then(() => (document.body.dataset.paid = 'yes'))">Pay invoice</button></body>`);
      return;
    }
    if (request.url === "/put") {
      response.setHeader("content-type", "text/html");
      response.end(`<!doctype html><body style="margin:0">
        <button style="width:300px;height:100px" onclick="fetch('/put-moved', { method: 'PUT', body: 'INV-4411' })">Update invoice</button></body>`);
      return;
    }
    if (request.url === "/form" || request.url === "/form-moved") {
      const action = request.url === "/form" ? "/pay" : "/pay-moved";
      response.setHeader("content-type", "text/html");
      response.end(`<!doctype html><body style="margin:0">
        <form method="post" action="${action}"><input type="hidden" name="invoice" value="INV-4411">
        <button style="width:300px;height:100px">Pay invoice</button></form></body>`);
      return;
    }
    if (request.url?.startsWith("/redirect")) {
      response.writeHead(302, { location: `${local}/from-redirect` }).end();
      return;
    }
    response.setHeader("content-type", "text/html");
    if (request.url === "/popup") {
      response.end(
        `<p>Signed in.</p><script>setTimeout(() => window.close(), 300)</script>`,
      );
      return;
    }
    response.end(`<!doctype html><body style="margin:0">
      <a href="/redirect" style="display:block;width:300px;height:100px;background:#ddd">Open the report</a>
      <a href="/popup" target="_blank" style="display:block;width:300px;height:100px;background:#bbb">Sign in</a>
      <img src="/redirect-image.png">
    </body>`);
  });
  local = await listen(secret);
  home = await listen(portal);
  folder = await mkdtemp(join(tmpdir(), "workbot-browser-"));
});

beforeEach(() => {
  hits = [];
  writes = [];
});

afterAll(async () => {
  await new Promise((done) => secret.close(done));
  await new Promise((done) => portal.close(done));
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

  test("blocks a redirect from the start site to 127.0.0.1, from a click or an image", async () => {
    const browser = await chromeBrowser(`${home}/`);
    try {
      await browser.goto(`${home}/`);
      await browser.click(150, 50);

      // The address bar shows the redirect's target, but what loads there is
      // the proxy's refusal: the server sees no request.
      expect(browser.url()).toBe(`${local}/from-redirect`);
      expect(hits).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  test("goes back to the page under a popup when the popup closes", async () => {
    const browser = await chromeBrowser(`${home}/`);
    try {
      await browser.goto(`${home}/`);
      await browser.click(150, 150);
      await browser.wait(1);

      expect(browser.url()).toBe(`${home}/`);
      expect((await browser.screenshot()).length).toBeGreaterThan(0);
    } finally {
      await browser.close();
    }
  });
});

describe("chromeBrowser's writes, live", () => {
  test("blocks a form's POST unless confirmWrite allows that one", async () => {
    const asked: string[] = [];
    const submit = async (
      confirmWrite?: (method: string, url: string) => Promise<boolean>,
    ) => {
      const browser = await chromeBrowser(`${home}/`, { confirmWrite });
      try {
        await browser.goto(`${home}/form`);
        await browser.click(150, 50);
        // What reached the portal by the time the click returned.
        return [...writes];
      } finally {
        await browser.close();
      }
    };

    await submit();
    expect(writes).toEqual([]);

    await submit(async (method, url) => {
      asked.push(`${method} ${url}`);
      return false;
    });
    expect(writes).toEqual([]);

    await submit(async (method, url) => {
      asked.push(`${method} ${url}`);
      return true;
    });
    expect(writes).toEqual(["POST /pay"]);
    expect(asked).toEqual([`POST ${home}/pay`, `POST ${home}/pay`]);
  });

  test("stops a write that a redirect would send on: a 307, or a 301 for a PUT", async () => {
    const run = async (page: string) => {
      const asked: string[] = [];
      writes = [];
      const browser = await chromeBrowser(`${home}/`, {
        confirmWrite: async (method, url) => {
          asked.push(`${method} ${url}`);
          return true;
        },
      });
      try {
        await browser.goto(`${home}${page}`);
        await browser.click(150, 50);
        await browser.wait(1);
        return { asked, writes: [...writes], url: browser.url() };
      } finally {
        await browser.close();
      }
    };

    const posted = await run("/form-moved");
    const put = await run("/put");

    expect(posted).toEqual({
      asked: [`POST ${home}/pay-moved`],
      writes: ["POST /pay-moved"],
      url: `${home}/pay-moved`,
    });
    expect(put.asked).toEqual([`PUT ${home}/put-moved`]);
    expect(put.writes).toEqual(["PUT /put-moved"]);
  });

  test("a click waits for an allowed write's request to finish", async () => {
    const browser = await chromeBrowser(`${home}/`, {
      confirmWrite: async () => true,
    });
    try {
      await browser.goto(`${home}/slow`);
      const started = Date.now();
      await browser.click(150, 50);

      expect(Date.now() - started).toBeGreaterThanOrEqual(1_400);
      expect(writes).toEqual(["POST /pay-slow"]);
    } finally {
      await browser.close();
    }
  });

  test("a click waits for the answer about its write before it returns", async () => {
    const browser = await chromeBrowser(`${home}/`, {
      // A person who takes a moment to answer yes.
      confirmWrite: () =>
        new Promise((done) => setTimeout(() => done(true), 1_500)),
    });
    try {
      await browser.goto(`${home}/form`);
      const started = Date.now();
      await browser.click(150, 50);

      expect(Date.now() - started).toBeGreaterThanOrEqual(1_400);
      expect(writes).toEqual(["POST /pay"]);
    } finally {
      await browser.close();
    }
  });
});

describe("browse, live", () => {
  test("looks up an invoice's status in the legacy portal, on the small model", async () => {
    const start = new URL("./fixtures/legacy-portal.html", import.meta.url)
      .href;
    const browser = await chromeBrowser(start);
    try {
      const result = await browse(
        "Find the payment status of invoice INV-4411 and report it word for word.",
        start,
        chatModel({ size: "small" }),
        browser,
        {
          maxSteps: 10,
          on: {
            step: (step, action, outcome) =>
              console.info(
                `${step}. ${action.action} (${action.why}) ${outcome}`,
              ),
          },
        },
      );
      console.info(result.outcome, result.text, result.usage);

      expect(result.outcome).toBe("done");
      expect(result.text).toContain(
        "Paid on 2026-09-10 by ACH, reference FS-88213",
      );
    } finally {
      await browser.close();
    }
  });
});
