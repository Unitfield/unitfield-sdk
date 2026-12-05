import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RateLimitError, UnitfieldError, ValidationError } from "./stubs/unitfield-sdk.js";
import { createInquiry, record, siteGet } from "./stubs/storefront.js";

type Route = { POST(request: Request): Promise<Response> };
const route = (await import(path.join(import.meta.dirname, "..", "template", "app", "api", "inquiry", "route.ts"))) as Route;

const ORIGIN = "https://site.test";
const TOKEN = "tok_single_use_secret";
const grant = { token: TOKEN, expiresAtUtc: "2026-12-05T12:30:00Z", disclosureVersion: "sms-v1" };
const post = (body: unknown, headers: Record<string, string> | null = { origin: ORIGIN }) =>
  route.POST(
    new Request(`${ORIGIN}/api/inquiry`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(headers ?? {}) },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
const valid = { kind: "contact", name: "Ada", email: "ada@example.test", phone: "(619) 555-0142", message: "Hello", turnstileToken: "ts", smsConsent: { version: "sms-v1" } };

const without = (key: keyof typeof valid) => Object.fromEntries(Object.entries(valid).filter(([name]) => name !== key));

beforeEach(() => {
  siteGet.mockReset().mockResolvedValue({ brand: { slug: "acme" } });
  createInquiry.mockReset().mockResolvedValue({ status: "accepted", smsConsent: grant });
  record.mockReset().mockResolvedValue({ optedIn: true, optedOut: false, canText: true, requiresStartKeyword: false });
});

describe("POST /api/inquiry: who may call it", () => {
  it("refuses a request without an Origin, with Origin null, a malformed Origin or another site's, and sends nothing", async () => {
    for (const headers of [null, { origin: "null" }, { origin: "not a url" }, { origin: "https://evil.test" }, { origin: "http://site.test" }]) {
      const response = await post(valid, headers);
      expect(response.status, JSON.stringify(headers)).toBe(403);
    }
    expect(createInquiry).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});

describe("POST /api/inquiry: the inquiry", () => {
  it("sends the inquiry from the server and answers only 202 accepted, never the token", async () => {
    const response = await post(valid);
    expect(response.status).toBe(202);
    expect(await response.text()).toBe(JSON.stringify({ status: "accepted" }));
    expect(JSON.stringify([...response.headers])).not.toContain(TOKEN);
    expect(createInquiry).toHaveBeenCalledOnce();
    expect(createInquiry).toHaveBeenCalledWith({ kind: "contact", name: "Ada", email: "ada@example.test", turnstileToken: "ts", phone: "(619) 555-0142", message: "Hello" });
  });

  it("maps a refused inquiry to a status the form understands", async () => {
    const cases: [unknown, number][] = [[new RateLimitError("x"), 429], [new ValidationError("x"), 400], [new TypeError("x"), 400], [new UnitfieldError("x"), 503]];
    for (const [error, status] of cases) {
      createInquiry.mockRejectedValueOnce(error);
      expect((await post(valid)).status).toBe(status);
    }
    expect(record).not.toHaveBeenCalled();
  });

  it("refuses a body that is not an inquiry before calling the API", async () => {
    for (const body of ["not json", "null", "[]", {}, { ...valid, kind: "other" }]) expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    expect(createInquiry).not.toHaveBeenCalled();
  });
});

describe("POST /api/inquiry: the text-message opt-in", () => {
  it("records once, with the token of this inquiry's answer, for the site's own organization", async () => {
    await post({ ...valid, org: "someone-else", consentToken: "from-the-browser" });
    expect(record).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith({ org: "acme", phone: "(619) 555-0142", disclosureVersion: "sms-v1", consentToken: TOKEN, email: "ada@example.test" });
  });

  it("makes no call when the box was not ticked", async () => {
    expect((await post(without("smsConsent"))).status).toBe(202);
    expect((await post({ ...valid, smsConsent: { version: " " } })).status).toBe(202);
    expect(record).not.toHaveBeenCalled();
  });

  it("makes no call when the API issued no token", async () => {
    for (const answer of [{ status: "accepted" }, { status: "accepted", smsConsent: null }, { status: "accepted", smsConsent: { token: "" } }]) {
      createInquiry.mockResolvedValueOnce(answer);
      expect((await post(valid)).status).toBe(202);
    }
    expect(record).not.toHaveBeenCalled();
  });

  it("makes no call for a number that is not US or Canadian, or when there is no phone", async () => {
    await post({ ...valid, phone: "+49 30 1234 5678" });
    await post(without("phone"));
    expect(record).not.toHaveBeenCalled();
  });

  it("still answers 202 when the opt-in fails, and never logs the token, the number or the email", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    record.mockRejectedValueOnce(new ValidationError(`token ${TOKEN} refused for (619) 555-0142`));
    siteGet.mockRejectedValueOnce(new Error("down"));
    for (let index = 0; index < 2; index++) {
      const response = await post(valid);
      expect(response.status).toBe(202);
      expect(await response.json()).toEqual({ status: "accepted" });
    }
    const output = JSON.stringify(logged.mock.calls);
    expect(output).not.toContain(TOKEN);
    expect(output).not.toContain("555");
    expect(output).not.toContain("ada@example.test");
  });

  it("sends the opt-in one time per request: a failure is not retried here", async () => {
    record.mockRejectedValue(new RateLimitError("x"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await post(valid);
    expect(record).toHaveBeenCalledOnce();
  });
});
