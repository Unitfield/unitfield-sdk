// @vitest-environment jsdom
import path from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Props = { mode: { kind: "development" }; listingPublicId?: string };
const { InquiryForm } = (await import(path.join(import.meta.dirname, "..", "template", "components", "inquiry-form.tsx"))) as { InquiryForm: ComponentType<Props> };

const DISCLOSURE = { version: "sms-v1", text: "Text me updates from Acme.", links: [{ label: "Privacy Policy", url: "https://example.test/privacy" }] };
const SAN_DIEGO = "(619) 555-0142";
const OTHER = "(619) 555-0199";

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;
let routes: { disclosure: Route; inquiry: Route };
let fetchMock: ReturnType<typeof vi.fn>;
const inquiryCalls = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST");
const inquiryBody = (index = 0) => JSON.parse(String((inquiryCalls()[index] as [string, RequestInit])[1].body)) as Record<string, unknown>;

beforeEach(() => {
  routes = { disclosure: () => Response.json(DISCLOSURE), inquiry: () => Response.json({ status: "accepted" }, { status: 202 }) };
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => (init?.method === "POST" ? routes.inquiry(url, init) : routes.disclosure(url, init)));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const typePhone = (value: string) => fireEvent.change(field(/^Phone/), { target: { value } });
const checkbox = () => screen.queryByRole("checkbox") as HTMLInputElement | null;

function renderForm() {
  render(createElement(InquiryForm, { mode: { kind: "development" } }));
  fireEvent.change(field(/^Name/), { target: { value: "Ada" } });
  fireEvent.change(field(/^Email/), { target: { value: "ada@example.test" } });
}
async function showBox(phone = SAN_DIEGO) {
  typePhone(phone);
  await waitFor(() => expect(checkbox()).not.toBeNull());
}
const send = () => fireEvent.submit(screen.getByRole("button", { name: /send message/i }).closest("form")!);
const sent = () => screen.findByRole("status");

describe("the opt-in box", () => {
  it("shows the API's text and links once a US or Canadian number is typed", async () => {
    renderForm();
    expect(checkbox()).toBeNull();
    await showBox();
    expect(checkbox()!.checked).toBe(false);
    expect(screen.getByText(DISCLOSURE.text)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Privacy Policy" }).getAttribute("href")).toBe("https://example.test/privacy");
  });

  it("stays hidden for numbers that cannot be texted", async () => {
    renderForm();
    for (const value of ["+49 32 234 567", "876 555 0142", "619-555-CALL", "12345"]) {
      typePhone(value);
      await act(async () => {});
      expect(checkbox(), value).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stays hidden when texting is not available, and does not ask again", async () => {
    routes.disclosure = () => Response.json({ code: "not_found" }, { status: 404 });
    renderForm();
    typePhone(SAN_DIEGO);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    typePhone(OTHER);
    await act(async () => {});
    expect(checkbox()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stays hidden for a disclosure that is incomplete or links to something that is not a web page", async () => {
    for (const body of [{ ...DISCLOSURE, links: undefined }, { ...DISCLOSURE, links: [{ label: "x", url: "javascript:alert(1)" }] }]) {
      cleanup();
      fetchMock.mockClear();
      routes.disclosure = () => Response.json(body);
      renderForm();
      typePhone(SAN_DIEGO);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      await act(async () => {});
      expect(checkbox()).toBeNull();
    }
  });

  it("tries again after a failure, so a short outage does not hide it for the rest of the visit", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    let calls = 0;
    routes.disclosure = () => (++calls === 1 ? Response.json({ code: "unavailable" }, { status: 503 }) : Response.json(DISCLOSURE));
    renderForm();
    typePhone(SAN_DIEGO);
    await waitFor(() => expect(calls).toBe(1));
    expect(checkbox()).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    await waitFor(() => expect(checkbox()).not.toBeNull());
    expect(calls).toBe(2);
  });

  it("gives up after a few failures", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    routes.disclosure = () => Response.json({ code: "unavailable" }, { status: 503 });
    renderForm();
    typePhone(SAN_DIEGO);
    for (let index = 0; index < 8; index++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(7000);
      });
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(checkbox()).toBeNull();
  });
});

describe("what a tick covers", () => {
  it("sends no opt-in for an unticked box, and the inquiry still goes through", async () => {
    renderForm();
    await showBox();
    send();
    await sent();
    expect(inquiryCalls()).toHaveLength(1);
    expect(inquiryBody()).not.toHaveProperty("smsConsent");
  });

  it("posts the inquiry to this site's own route, with the ticked wording and never a token", async () => {
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    expect(checkbox()!.checked).toBe(true);
    send();
    await sent();
    expect(inquiryCalls()).toHaveLength(1);
    const [url] = inquiryCalls()[0] as [string, RequestInit];
    expect(url).toBe("/api/inquiry");
    expect(inquiryBody()).toMatchObject({ kind: "contact", name: "Ada", email: "ada@example.test", phone: SAN_DIEGO, smsConsent: { version: "sms-v1" } });
    expect(inquiryBody()).not.toHaveProperty("consentToken");
    expect(fetchMock.mock.calls.every(([target]) => target === "/api/inquiry" || target === "/api/sms-consent")).toBe(true);
  });

  it("never reads or shows a token the server might send back", async () => {
    routes.inquiry = () => Response.json({ status: "accepted", smsConsent: { token: "tok_leak" } }, { status: 202 });
    const { container } = render(createElement(InquiryForm, { mode: { kind: "development" } }));
    fireEvent.change(field(/^Name/), { target: { value: "Ada" } });
    fireEvent.change(field(/^Email/), { target: { value: "ada@example.test" } });
    await showBox();
    fireEvent.click(checkbox()!);
    send();
    await sent();
    expect(container.innerHTML).not.toContain("tok_leak");
  });

  it("unchecks the box when the number changes, and a new number needs a fresh tick", async () => {
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    typePhone(OTHER);
    expect(checkbox()!.checked).toBe(false);
    send();
    await sent();
    expect(inquiryBody()).not.toHaveProperty("smsConsent");
  });

  it("does not bring the tick back when the old number is typed again, or when the box goes away and returns", async () => {
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    typePhone("");
    expect(checkbox()).toBeNull();
    typePhone(SAN_DIEGO);
    await waitFor(() => expect(checkbox()).not.toBeNull());
    expect(checkbox()!.checked).toBe(false);
    fireEvent.click(checkbox()!);
    typePhone("619 555 01");
    typePhone("(619) 555-0142");
    expect(checkbox()!.checked).toBe(false);
    send();
    await sent();
    expect(inquiryBody()).not.toHaveProperty("smsConsent");
  });

  it("keeps the tick when only the spelling of the same number changes", async () => {
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    typePhone("619-555-0142");
    expect(checkbox()!.checked).toBe(true);
  });

  it("sends what the form held when it was sent, not what it was edited to while sending", async () => {
    let finish: (value: Response) => void = () => {};
    routes.inquiry = () => new Promise<Response>((resolve) => (finish = resolve));
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    send();
    typePhone(OTHER);
    await act(async () => finish(Response.json({ status: "accepted" }, { status: 202 })));
    await sent();
    expect(inquiryBody().phone).toBe(SAN_DIEGO);
    expect(inquiryBody().smsConsent).toEqual({ version: "sms-v1" });
  });
});

describe("a refused inquiry", () => {
  it("shows the error and lets the visitor send again", async () => {
    for (const [status, message] of [[429, /too many/i], [400, /check your name/i], [503, /could not send/i]] as const) {
      cleanup();
      routes.inquiry = () => Response.json({ code: "x" }, { status });
      renderForm();
      await showBox();
      fireEvent.click(checkbox()!);
      send();
      expect((await screen.findByRole("alert")).textContent).toMatch(message);
    }
  });

  it("shows the error when the request fails", async () => {
    routes.inquiry = () => Promise.reject(new TypeError("offline"));
    renderForm();
    send();
    expect((await screen.findByRole("alert")).textContent).toMatch(/something went wrong/i);
  });
});
