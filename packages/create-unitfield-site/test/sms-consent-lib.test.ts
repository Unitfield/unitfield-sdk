import path from "node:path";
import { describe, expect, it } from "vitest";

type Lib = {
  usPhone(value: string): string | null;
  isSameOrigin(request: Request): boolean;
  consentToRecord(ticked: { phone: string; version: string } | null, phone: string, shownVersion: string | null): { phone: string; version: string } | null;
  consentTokenOf(answer: unknown): string | null;
  parseDisclosure(body: unknown): { version: string; text: string; links: { label: string; url: string }[] } | null;
};
const lib = (await import(path.join(import.meta.dirname, "..", "template", "lib", "sms-consent.ts"))) as Lib;

const asRequest = (headers: Record<string, string>, url = "https://site.test/api/sms-consent") => new Request(url, { method: "POST", headers });

describe("usPhone", () => {
  it("accepts US and Canadian numbers in the usual spellings and normalizes them", () => {
    for (const value of ["(619) 555-0142", "619-555-0142", "619.555.0142", "1 619 555 0142", "+1 (619) 555-0142", "+16195550142", " 6195550142 ", "416 555 0199"]) {
      expect(lib.usPhone(value), value).toMatch(/^\+1[2-9]\d{2}[2-9]\d{6}$/);
    }
    expect(lib.usPhone("(619) 555-0142")).toBe("+16195550142");
  });

  it("rejects other countries, including the other +1 countries", () => {
    for (const value of ["+49 32 234 567", "+44 20 7946 0958", "+49 30 1234 5678 9", "876 555 0142", "+1 876 555 0142", "242-555-0142", "809 555 0142"]) {
      expect(lib.usPhone(value), value).toBeNull();
    }
  });

  it("rejects letters, stray symbols and numbers that cannot be dialled", () => {
    for (const value of ["", "   ", "619-555-CALL", "6a1b9c5d5e5f0g1h4i2", "619 555 014", "019 555 0142", "619 055 0142", "619-555-0142 ext 5", "+6195550142", "6195550142+"]) {
      expect(lib.usPhone(value), value).toBeNull();
    }
  });
});

describe("isSameOrigin", () => {
  it("accepts the site's own origin", () => {
    expect(lib.isSameOrigin(asRequest({ origin: "https://site.test" }))).toBe(true);
  });

  it("rejects a missing, null, malformed or foreign Origin without throwing", () => {
    for (const origin of [undefined, "null", "not a url", "", "https://evil.test", "https://site.test.evil.test", "http://site.test", "https://site.test:8443"]) {
      expect(lib.isSameOrigin(asRequest(origin === undefined ? {} : { origin })), String(origin)).toBe(false);
    }
  });

  it("goes by the address the visitor used when a proxy forwards the request", () => {
    const proxied = (origin: string) => asRequest({ origin, "x-forwarded-host": "www.example.test", "x-forwarded-proto": "https" }, "http://localhost:3000/api/sms-consent");
    expect(lib.isSameOrigin(proxied("https://www.example.test"))).toBe(true);
    expect(lib.isSameOrigin(proxied("http://localhost:3000"))).toBe(false);
  });
});

describe("consentToRecord", () => {
  const ticked = { phone: "+16195550142", version: "v1" };
  it("records a tick for the number and wording it was made for", () => {
    expect(lib.consentToRecord(ticked, "(619) 555-0142", "v1")).toEqual(ticked);
  });
  it("never records for another number, other wording, no wording shown or no tick", () => {
    expect(lib.consentToRecord(ticked, "(619) 555-0199", "v1")).toBeNull();
    expect(lib.consentToRecord(ticked, "(619) 555-0142", "v2")).toBeNull();
    expect(lib.consentToRecord(ticked, "(619) 555-0142", null)).toBeNull();
    expect(lib.consentToRecord(ticked, "", "v1")).toBeNull();
    expect(lib.consentToRecord(null, "(619) 555-0142", "v1")).toBeNull();
  });
});

describe("parseDisclosure", () => {
  const good = { version: "v1", text: "Text me.", links: [{ label: "Privacy", url: "https://example.test/privacy" }] };
  it("keeps a complete disclosure", () => {
    expect(lib.parseDisclosure(good)).toEqual(good);
    expect(lib.parseDisclosure({ ...good, links: [] })).toEqual({ ...good, links: [] });
  });
  it("drops one that is incomplete or carries a link that is not http(s)", () => {
    for (const body of [null, "x", {}, { ...good, links: undefined }, { ...good, links: null }, { ...good, version: " " }, { ...good, text: "" }, { ...good, links: [{ label: "x", url: "javascript:alert(1)" }] }, { ...good, links: [{ label: "x", url: "/relative" }] }, { ...good, links: [{ label: 1, url: "https://example.test" }] }]) {
      expect(lib.parseDisclosure(body), JSON.stringify(body)).toBeNull();
    }
  });
});

describe("consentTokenOf", () => {
  it("reads the token of the inquiry answer", () => {
    expect(lib.consentTokenOf({ status: "accepted", smsConsent: { token: " tok_1 ", expiresAtUtc: "2026-12-05T12:30:00Z", disclosureVersion: "v1" } })).toBe("tok_1");
  });

  it("is null when the API issued none or the answer is not well formed", () => {
    for (const answer of [null, undefined, "x", [], {}, { status: "accepted" }, { smsConsent: null }, { smsConsent: "tok" }, { smsConsent: {} }, { smsConsent: { token: 5 } }, { smsConsent: { token: "  " } }]) {
      expect(lib.consentTokenOf(answer), JSON.stringify(answer)).toBeNull();
    }
  });
});
