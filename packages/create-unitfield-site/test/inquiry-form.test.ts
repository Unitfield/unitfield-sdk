// @vitest-environment jsdom
import path from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInquiry } from "./stubs/unitfield-react.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Props = { mode: { kind: "development" }; listingPublicId?: string };
const { InquiryForm } = (await import(path.join(import.meta.dirname, "..", "template", "components", "inquiry-form.tsx"))) as { InquiryForm: ComponentType<Props> };

const DISCLOSURE = { version: "sms-v1", text: "Text me updates from Acme.", links: [{ label: "Privacy Policy", url: "https://example.test/privacy" }] };
const SAN_DIEGO = "(619) 555-0142";
const OTHER = "(619) 555-0199";

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;
let routes: { disclosure: Route; consent: Route };
let fetchMock: ReturnType<typeof vi.fn>;
const consentCalls = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST");

beforeEach(() => {
  routes = { disclosure: () => Response.json(DISCLOSURE), consent: () => new Response(null, { status: 204 }) };
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => (init?.method === "POST" ? routes.consent(url, init) : routes.disclosure(url, init)));
  vi.stubGlobal("fetch", fetchMock);
  createInquiry.mockReset().mockResolvedValue({ status: "accepted" });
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
    expect(createInquiry).toHaveBeenCalledOnce();
    expect(consentCalls()).toHaveLength(0);
  });

  it("records a ticked box for that number and wording once the inquiry went through", async () => {
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    expect(checkbox()!.checked).toBe(true);
    send();
    await sent();
    await waitFor(() => expect(consentCalls()).toHaveLength(1));
    const [url, init] = consentCalls()[0] as [string, RequestInit];
    expect(url).toBe("/api/sms-consent");
    expect(JSON.parse(String(init.body))).toEqual({ phone: "+16195550142", disclosureVersion: "sms-v1", email: "ada@example.test" });
    expect(init.keepalive).toBe(true);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(createInquiry.mock.invocationCallOrder[0]!).toBeLessThan(fetchMock.mock.invocationCallOrder.at(-1)!);
  });

  it("unchecks the box when the number changes, and a new number needs a fresh tick", async () => {
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    typePhone(OTHER);
    expect(checkbox()!.checked).toBe(false);
    send();
    await sent();
    expect(consentCalls()).toHaveLength(0);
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
    expect(consentCalls()).toHaveLength(0);
  });

  it("keeps the tick when only the spelling of the same number changes", async () => {
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    typePhone("619-555-0142");
    expect(checkbox()!.checked).toBe(true);
  });

  it("records what the form held when it was sent, not what it was edited to while sending", async () => {
    let finish: (value: unknown) => void = () => {};
    createInquiry.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    send();
    typePhone(OTHER);
    await act(async () => finish({ status: "accepted" }));
    await sent();
    await waitFor(() => expect(consentCalls()).toHaveLength(1));
    expect(JSON.parse(String((consentCalls()[0] as [string, RequestInit])[1].body)).phone).toBe("+16195550142");
  });

  it("records nothing when the inquiry failed", async () => {
    createInquiry.mockRejectedValue(new Error("down"));
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    send();
    await screen.findByRole("alert");
    expect(consentCalls()).toHaveLength(0);
  });
});

describe("the opt-in is separate from the inquiry", () => {
  it("shows the inquiry as sent at once, while the opt-in request is still waiting", async () => {
    routes.consent = () => new Promise<Response>(() => {});
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    send();
    expect(await sent()).toBeTruthy();
    expect(consentCalls()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /sending/i })).toBeNull();
  });

  it("still shows the inquiry as sent when the opt-in request fails or is refused", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const consent of [() => Promise.reject(new TypeError("offline")), () => new Response(null, { status: 503 })] as Route[]) {
      cleanup();
      routes.consent = consent;
      renderForm();
      await showBox();
      fireEvent.click(checkbox()!);
      send();
      await sent();
    }
    await waitFor(() => expect(logged).toHaveBeenCalled());
  });
});
