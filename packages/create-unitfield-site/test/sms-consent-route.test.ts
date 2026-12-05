import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { NotFoundError, RateLimitError, UnitfieldError, ValidationError } from "./stubs/unitfield-sdk.js";
import { disclosure, record, siteGet } from "./stubs/storefront.js";

type Route = { GET(): Promise<Response>; POST(request: Request): Promise<Response> };
const route = (await import(path.join(import.meta.dirname, "..", "template", "app", "api", "sms-consent", "route.ts"))) as Route;

const ORIGIN = "https://site.test";
const post = (body: unknown, headers: Record<string, string> | null = { origin: ORIGIN }) =>
  route.POST(
    new Request(`${ORIGIN}/api/sms-consent`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(headers ?? {}) },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
const valid = { phone: "(619) 555-0142", disclosureVersion: "v1", email: "ada@example.test" };

beforeEach(() => {
  siteGet.mockReset().mockResolvedValue({ brand: { slug: "acme" } });
  record.mockReset().mockResolvedValue({ optedIn: true, optedOut: false, canText: true, requiresStartKeyword: false });
  disclosure.mockReset();
});

describe("POST /api/sms-consent: who may call it", () => {
  it("refuses a request without an Origin, with Origin null, a malformed Origin or another site's, and records nothing", async () => {
    for (const headers of [null, { origin: "null" }, { origin: "not a url" }, { origin: "https://evil.test" }, { origin: "http://site.test" }]) {
      const response = await post(valid, headers);
      expect(response.status, JSON.stringify(headers)).toBe(403);
      expect(await response.json()).toEqual({ code: "forbidden" });
    }
    expect(record).not.toHaveBeenCalled();
  });
});

describe("POST /api/sms-consent: what it records", () => {
  it("records for the site's own organization and answers an empty 204", async () => {
    const response = await post({ ...valid, org: "someone-else", phone: "  (619) 555-0142 ", disclosureVersion: " v1 " });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(record).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith({ org: "acme", phone: "(619) 555-0142", disclosureVersion: "v1", email: "ada@example.test" });
  });

  it("tells the visitor nothing about the number's messaging status", async () => {
    for (const result of [
      { optedIn: false, optedOut: true, canText: false, requiresStartKeyword: true },
      { optedIn: true, optedOut: false, canText: true, requiresStartKeyword: false },
    ]) {
      record.mockResolvedValueOnce(result);
      const response = await post(valid);
      expect(response.status).toBe(204);
      expect(await response.text()).toBe("");
      expect(JSON.stringify([...response.headers])).not.toMatch(/opted|cantext|keyword/i);
    }
  });

  it("refuses a missing, blank, non-string or non-US/CA phone or a blank version before calling the API", async () => {
    const bad = [
      {},
      { ...valid, phone: "" },
      { ...valid, phone: "   " },
      { ...valid, phone: 6195550142 },
      { ...valid, phone: "+49 30 1234 5678" },
      { ...valid, phone: "876 555 0142" },
      { ...valid, disclosureVersion: "" },
      { ...valid, disclosureVersion: "  " },
      { ...valid, disclosureVersion: null },
      "not json",
      "null",
      "[]",
    ];
    for (const body of bad) {
      const response = await post(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await response.json()).toEqual({ code: "invalid_request" });
    }
    expect(record).not.toHaveBeenCalled();
  });

  it("sends no email when none or a blank one was given", async () => {
    await post({ phone: valid.phone, disclosureVersion: "v1", email: "  " });
    expect(record).toHaveBeenCalledWith({ org: "acme", phone: valid.phone, disclosureVersion: "v1" });
  });

  it("names each failure for what it is, and never as a rejected number when the API is down", async () => {
    const cases: [unknown, number, string][] = [
      [new NotFoundError("x"), 404, "not_found"],
      [new RateLimitError("x"), 429, "rate_limited"],
      [new ValidationError("x"), 422, "rejected"],
      [new UnitfieldError("x"), 503, "unavailable"],
      [new TypeError("x"), 503, "unavailable"],
    ];
    for (const [error, status, code] of cases) {
      record.mockRejectedValueOnce(error);
      const response = await post(valid);
      expect(response.status, code).toBe(status);
      expect(await response.json()).toEqual({ code });
    }
  });
});

describe("GET /api/sms-consent", () => {
  it("serves the disclosure uncached", async () => {
    const body = { version: "v1", text: "Text me.", links: [] };
    disclosure.mockResolvedValue(body);
    const response = await route.GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(body);
    expect(disclosure).toHaveBeenCalledWith("acme");
  });

  it("answers 404 only when texting is not available, and 503 for a failure the form may try again", async () => {
    disclosure.mockRejectedValueOnce(new NotFoundError("x"));
    expect((await route.GET()).status).toBe(404);
    disclosure.mockRejectedValueOnce(new UnitfieldError("x"));
    expect((await route.GET()).status).toBe(503);
    siteGet.mockRejectedValueOnce(new Error("down"));
    expect((await route.GET()).status).toBe(503);
  });
});
