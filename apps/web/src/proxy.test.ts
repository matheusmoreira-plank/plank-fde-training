import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { describe, expect, test } from "vitest";
import nextConfig from "../next.config";
import { config, proxy } from "@/proxy";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function visit(url: string, cookie?: string) {
  return proxy(
    new NextRequest(url, { headers: cookie ? { cookie } : undefined }),
  );
}

describe("proxy", () => {
  test("gives a new visitor a random id in an httpOnly cookie", () => {
    const response = visit("https://workbot.example/chat");

    const cookie = response.cookies.get("visitor");
    expect(cookie?.value).toMatch(UUID);
    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
  });

  test("passes the new id on to the page rendering the same request", () => {
    const response = visit("http://localhost:3000/chat");

    const id = response.cookies.get("visitor")?.value;
    expect(response.headers.get("x-middleware-request-cookie")).toContain(
      `visitor=${id}`,
    );
  });

  test("leaves the cookie off Secure on plain http, such as localhost", () => {
    const response = visit("http://localhost:3000/");

    expect(response.cookies.get("visitor")?.secure).toBe(false);
  });

  test("keeps a visitor's existing id", () => {
    const id = crypto.randomUUID();

    const response = visit("http://localhost:3000/chat", `visitor=${id}`);

    expect(response.cookies.get("visitor")).toBeUndefined();
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  test("replaces a cookie that isn't a UUID", () => {
    const response = visit(
      "http://localhost:3000/chat",
      "visitor=alice@example.com",
    );

    expect(response.cookies.get("visitor")?.value).toMatch(UUID);
  });

  test("gives each visitor a different id", () => {
    const first = visit("http://localhost:3000/").cookies.get("visitor");
    const second = visit("http://localhost:3000/").cookies.get("visitor");

    expect(first?.value).not.toBe(second?.value);
  });
});

describe("config.matcher", () => {
  test.each([
    ["/", true],
    ["/requests/new", true],
    ["/requests/6c1f2e4a-1b2c-4d3e-8f90-123456789abc", true],
    ["/api/health", false],
    ["/api/requests", false],
    ["/_next/static/chunks/main.js", false],
    ["/_next/image", false],
    ["/favicon.ico", false],
  ])("%s runs the proxy: %s", (url, runs) => {
    expect(unstable_doesMiddlewareMatch({ config, nextConfig, url })).toBe(
      runs,
    );
  });
});

describe("the proxy's sign-in", () => {
  test("sends an employee's page with no session to sign in, back to it", () => {
    const response = visit("https://workbot.example/admin/inbox?status=open");

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("next")).toBe("/admin/inbox?status=open");
  });

  test("lets a request with a session through, for the page to check it", () => {
    const response = visit(
      "https://workbot.example/requests",
      "workbot_session=a-token",
    );

    expect(response.headers.get("location")).toBeNull();
  });

  test("leaves a public page alone", () => {
    expect(
      visit("https://workbot.example/chat").headers.get("location"),
    ).toBeNull();
  });
});
