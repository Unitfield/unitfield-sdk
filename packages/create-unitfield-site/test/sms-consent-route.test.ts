import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { NotFoundError, UnitfieldError } from "./stubs/unitfield-sdk.js";
import { disclosure, siteGet } from "./stubs/storefront.js";

type Route = { GET(): Promise<Response>; POST?: unknown };
const route = (await import(path.join(import.meta.dirname, "..", "template", "app", "api", "sms-consent", "route.ts"))) as Route;

beforeEach(() => {
  siteGet.mockReset().mockResolvedValue({ brand: { slug: "acme" } });
  disclosure.mockReset();
});

describe("GET /api/sms-consent", () => {
  it("no longer records an opt-in: that happens server side in /api/inquiry, with the inquiry's token", () => {
    expect(route.POST).toBeUndefined();
  });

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
