import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { Account } from "@/lib/accounts";
import { config } from "@/lib/config";
import { query, withCustomer } from "@/lib/db";
import {
  dueFor,
  messageFor,
  nextStep,
  OutreachNotConfigured,
  SEQUENCE,
  socialDrafts,
  suppress,
  type Thread,
  unsubscribeToken,
  verifyUnsubscribe,
} from "@/lib/outreach";

const SECRET = "test-unsubscribe-secret";

export const dealer: Account = {
  id: "cedar-ridge-lumber",
  name: "Cedar Ridge Lumber",
  website: "https://cedarridge.example",
  state: "OR",
  facts: {
    independentDealer: {
      value: true,
      evidence: {
        url: "https://cedarridge.example/about",
        quote: "Family owned since 1952.",
      },
    },
    employees: {
      value: 140,
      evidence: {
        url: "https://cedarridge.example/about",
        quote: "Our 140 employees.",
      },
    },
    locations: {
      value: 4,
      evidence: {
        url: "https://cedarridge.example/locations",
        quote: "4 yards across the valley.",
      },
    },
    contractorCredit: null,
    onlineAccounts: null,
    hiringBackOffice: null,
    delivery: null,
    buyingGroup: null,
  },
  notes: "",
};

const original = { ...config.outreach };
const originalAppUrl = config.appUrl;

beforeEach(async () => {
  Object.assign(config.outreach, {
    sender: "Matheus Moreira <matheus@workbot.example>",
    postalAddress: "100 Main Street, Suite 2, Portland, OR 97204, USA",
    unsubscribeSecret: SECRET,
  });
  config.appUrl = "https://workbot.example";
  await query("delete from suppressions");
});

afterEach(() => {
  Object.assign(config.outreach, original);
  config.appUrl = originalAppUrl;
});

describe("every message", () => {
  test("carries its sender, a postal address and a one-click unsubscribe, in the body and the headers", () => {
    for (const { step } of SEQUENCE) {
      const message = messageFor(dealer, step, "info@cedarridge.example");
      expect(message.from).toBe(config.outreach.sender);
      expect(message.text).toContain(config.outreach.postalAddress);
      const link = `${config.appUrl}/api/unsubscribe?token=${unsubscribeToken("info@cedarridge.example", SECRET)}`;
      expect(message.text).toContain(link);
      expect(message.headers).toEqual({
        "List-Unsubscribe": `<${link}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      });
    }
  });

  test("names a fact the research found, with the page it came from", () => {
    const first = messageFor(dealer, 1, "info@cedarridge.example");
    expect(first.text).toContain(
      "4 locations (https://cedarridge.example/locations)",
    );
  });

  test("can't be made with an opt-out a recipient can't reach, as on localhost or plain http", () => {
    for (const address of [
      "http://localhost:3000",
      "http://workbot.example",
      "https://localhost:3000",
    ]) {
      config.appUrl = address;
      expect(
        () => messageFor(dealer, 1, "info@cedarridge.example"),
        address,
      ).toThrow(OutreachNotConfigured);
    }
  });

  test("can't be made without a sender, a postal address or the signing secret", () => {
    Object.assign(config.outreach, { postalAddress: undefined });
    expect(() => messageFor(dealer, 1, "info@cedarridge.example")).toThrow(
      OutreachNotConfigured,
    );
  });
});

describe("the unsubscribe link", () => {
  test("names its address, and a forged or altered one names none", () => {
    const token = unsubscribeToken("info@cedarridge.example", SECRET);
    expect(verifyUnsubscribe(token, SECRET)).toBe("info@cedarridge.example");

    const [, mac] = token.split(".");
    const forged = `${Buffer.from("ceo@other.example").toString("base64url")}.${mac}`;
    expect(verifyUnsubscribe(forged, SECRET)).toBeNull();
    expect(
      verifyUnsubscribe(
        unsubscribeToken("info@cedarridge.example", "another"),
        SECRET,
      ),
    ).toBeNull();
    expect(verifyUnsubscribe("not-a-token", SECRET)).toBeNull();
    // With no secret configured, no token is valid.
    config.outreach.unsubscribeSecret = undefined;
    expect(verifyUnsubscribe(token)).toBeNull();
  });
});

describe("the sequence", () => {
  const day = 24 * 60 * 60 * 1000;
  const started = new Date("2027-01-04T09:00:00Z");
  const thread = (sent: number, repliedAt: Date | null = null): Thread => ({
    address: "info@cedarridge.example",
    startedAt: started,
    sent,
    repliedAt,
  });
  const at = (days: number) => new Date(started.getTime() + days * day);

  test("sends 3 emails on days 0, 4 and 10, each once, and nothing after the last", () => {
    expect(nextStep(thread(0), at(0), false)).toBe(1);
    expect(nextStep(thread(1), at(3), false)).toBeNull();
    expect(nextStep(thread(1), at(4), false)).toBe(2);
    expect(nextStep(thread(2), at(10), false)).toBe(3);
    expect(nextStep(thread(3), at(30), false)).toBeNull();
  });

  test("owes nothing after a reply", () => {
    expect(nextStep(thread(1, at(1)), at(4), false)).toBeNull();
  });

  test("keeps each customer's unsubscribe, though 2 share an address", async () => {
    await suppress("info@cedarridge.example", "unsubscribed");
    await withCustomer("harbor-dental", () =>
      suppress("info@cedarridge.example", "unsubscribed"),
    );
    expect(await dueFor(thread(1), at(4))).toBeNull();
    expect(
      await withCustomer("harbor-dental", () => dueFor(thread(1), at(4))),
    ).toBeNull();
  });

  test("owes nothing to an address that unsubscribed, checked against the suppressions first", async () => {
    expect(await dueFor(thread(1), at(4))).toBe(2);
    await suppress("Info@CedarRidge.example", "unsubscribed");
    expect(await dueFor(thread(1), at(4))).toBeNull();
  });
});

describe("socialDrafts", () => {
  test("drafts a LinkedIn and an Instagram message from the same evidence, for a person to send", () => {
    const drafts = socialDrafts(dealer);
    expect(drafts.linkedin).toContain("https://cedarridge.example/locations");
    expect(drafts.instagram).toContain("Cedar Ridge Lumber");
  });
});
