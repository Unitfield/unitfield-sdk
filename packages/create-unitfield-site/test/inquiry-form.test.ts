// @vitest-environment jsdom
import path from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInquiry, disclosure as readDisclosure, record } from "./stubs/storefront.js";
import { NotFoundError, RateLimitError, UnitfieldError, ValidationError } from "./stubs/unitfield-sdk.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Props = { mode: { kind: "development" }; org: string; listingPublicId?: string };
const { InquiryForm } = (await import(path.join(import.meta.dirname, "..", "template", "components", "inquiry-form.tsx"))) as { InquiryForm: ComponentType<Props> };

const DISCLOSURE = { version: "sms-v1", text: "Text me updates from Acme.", links: [{ label: "Privacy Policy", url: "https://example.test/privacy" }] };
const SAN_DIEGO = "(619) 555-0142";
const OTHER = "(619) 555-0199";
const TOKEN = "tok_single_use_secret";
const grant = { token: TOKEN, expiresAtUtc: "2026-12-05T12:30:00Z", disclosureVersion: "sms-v1" };

beforeEach(() => {
  readDisclosure.mockReset().mockResolvedValue(DISCLOSURE);
  createInquiry.mockReset().mockResolvedValue({ status: "accepted", smsConsent: grant });
  record.mockReset().mockResolvedValue({ recorded: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const typePhone = (value: string) => fireEvent.change(field(/^Phone/), { target: { value } });
const checkbox = () => screen.queryByRole("checkbox") as HTMLInputElement | null;

function renderForm() {
  render(createElement(InquiryForm, { mode: { kind: "development" }, org: "acme" }));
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
  it("shows the API's text and links once a US number is typed, read for the site's own organization", async () => {
    renderForm();
    expect(checkbox()).toBeNull();
    await showBox();
    expect(checkbox()!.checked).toBe(false);
    expect(screen.getByText(DISCLOSURE.text)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Privacy Policy" }).getAttribute("href")).toBe("https://example.test/privacy");
    expect(readDisclosure).toHaveBeenCalledOnce();
    expect(readDisclosure.mock.calls[0]![0]).toBe("acme");
    expect(readDisclosure.mock.calls[0]![1]).toMatchObject({ timeoutMs: expect.any(Number) });
  });

  it("stays hidden for numbers that cannot be texted", async () => {
    renderForm();
    for (const value of ["+49 32 234 567", "876 555 0142", "(416) 555-0142", "+1 604 555 0142", "619-555-CALL", "12345"]) {
      typePhone(value);
      await act(async () => {});
      expect(checkbox(), value).toBeNull();
    }
    expect(readDisclosure).not.toHaveBeenCalled();
  });

  it("stays hidden when texting is not available, and does not ask again", async () => {
    readDisclosure.mockRejectedValue(new NotFoundError("x"));
    renderForm();
    typePhone(SAN_DIEGO);
    await waitFor(() => expect(readDisclosure).toHaveBeenCalledTimes(1));
    typePhone(OTHER);
    await act(async () => {});
    expect(checkbox()).toBeNull();
    expect(readDisclosure).toHaveBeenCalledTimes(1);
  });

  it("stays hidden for a disclosure that is incomplete or links to something that is not a web page", async () => {
    for (const body of [{ ...DISCLOSURE, links: undefined }, { ...DISCLOSURE, links: [{ label: "x", url: "javascript:alert(1)" }] }]) {
      cleanup();
      readDisclosure.mockClear().mockResolvedValue(body);
      renderForm();
      typePhone(SAN_DIEGO);
      await waitFor(() => expect(readDisclosure).toHaveBeenCalledTimes(1));
      await act(async () => {});
      expect(checkbox()).toBeNull();
    }
  });

  it("tries again after a failure, so a short outage does not hide it for the rest of the visit", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    readDisclosure.mockRejectedValueOnce(new UnitfieldError("down"));
    renderForm();
    typePhone(SAN_DIEGO);
    await waitFor(() => expect(readDisclosure).toHaveBeenCalledTimes(1));
    expect(checkbox()).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    await waitFor(() => expect(checkbox()).not.toBeNull());
    expect(readDisclosure).toHaveBeenCalledTimes(2);
  });

  it("gives up after a few failures", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    readDisclosure.mockRejectedValue(new UnitfieldError("down"));
    renderForm();
    typePhone(SAN_DIEGO);
    for (let index = 0; index < 8; index++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(7000);
      });
    }
    expect(readDisclosure).toHaveBeenCalledTimes(3);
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
    expect(createInquiry.mock.calls[0]![0]).not.toHaveProperty("smsConsentVersion");
    expect(record).not.toHaveBeenCalled();
  });

  it("sends the inquiry from the browser, then the opt-in once with that inquiry's token, from the browser too", async () => {
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    expect(checkbox()!.checked).toBe(true);
    send();
    await sent();
    expect(createInquiry).toHaveBeenCalledOnce();
    expect(createInquiry.mock.calls[0]![0]).toMatchObject({ kind: "contact", name: "Ada", email: "ada@example.test", phone: SAN_DIEGO, turnstileToken: "turnstile-not-configured" });
    expect(createInquiry.mock.calls[0]![0]).not.toHaveProperty("smsConsent");
    // The tick goes with the inquiry as the version of the text it was made for: the API issues the token only for a ticked box.
    expect(createInquiry.mock.calls[0]![0]).toMatchObject({ smsConsentVersion: "sms-v1" });
    await waitFor(() => expect(record).toHaveBeenCalledOnce());
    expect(record.mock.calls[0]![0]).toEqual({ org: "acme", phone: SAN_DIEGO, disclosureVersion: "sms-v1", consentToken: TOKEN, email: "ada@example.test" });
    expect(record.mock.calls[0]![1]).toMatchObject({ timeoutMs: expect.any(Number) });
    expect(createInquiry.mock.invocationCallOrder[0]!).toBeLessThan(record.mock.invocationCallOrder[0]!);
  });

  it("never shows the token", async () => {
    const { container } = render(createElement(InquiryForm, { mode: { kind: "development" }, org: "acme" }));
    fireEvent.change(field(/^Name/), { target: { value: "Ada" } });
    fireEvent.change(field(/^Email/), { target: { value: "ada@example.test" } });
    await showBox();
    fireEvent.click(checkbox()!);
    send();
    await sent();
    await waitFor(() => expect(record).toHaveBeenCalledOnce());
    expect(container.innerHTML).not.toContain(TOKEN);
  });

  it("makes no opt-in call when the API issued no token", async () => {
    for (const answer of [{ status: "accepted" }, { status: "accepted", smsConsent: null }, { status: "accepted", smsConsent: { token: "" } }]) {
      cleanup();
      createInquiry.mockResolvedValueOnce(answer);
      renderForm();
      await showBox();
      fireEvent.click(checkbox()!);
      send();
      await sent();
    }
    await act(async () => {});
    expect(record).not.toHaveBeenCalled();
  });

  it("makes no opt-in call when the token was issued for another wording than the one ticked, and says so without the token", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    createInquiry.mockResolvedValue({ status: "accepted", smsConsent: { ...grant, disclosureVersion: "sms-v2" } });
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    send();
    await sent();
    await act(async () => {});
    expect(record).not.toHaveBeenCalled();
    expect(warned).toHaveBeenCalledOnce();
    expect(JSON.stringify(warned.mock.calls)).not.toContain(TOKEN);
  });

  it("does not hold the form on 'Sending...' while the opt-in is in flight, and a failed opt-in leaves the sent notice alone", async () => {
    let fail: (error: unknown) => void = () => {};
    record.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    send();
    await sent();
    await waitFor(() => expect(record).toHaveBeenCalledOnce());
    await act(async () => fail(new ValidationError(`token ${TOKEN} refused for ${SAN_DIEGO} ada@example.test`)));
    expect(screen.getByRole("status")).toBeTruthy();
    const output = JSON.stringify(logged.mock.calls);
    expect(output).not.toContain(TOKEN);
    expect(output).not.toContain("555");
    expect(output).not.toContain("ada@example.test");
  });

  it("sends the opt-in one time: a failure is not retried here", async () => {
    record.mockRejectedValue(new RateLimitError("x"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    send();
    await sent();
    await waitFor(() => expect(record).toHaveBeenCalledOnce());
    await act(async () => {});
    expect(record).toHaveBeenCalledOnce();
  });

  it("unchecks the box when the number changes, and a new number needs a fresh tick", async () => {
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    typePhone(OTHER);
    expect(checkbox()!.checked).toBe(false);
    send();
    await sent();
    await act(async () => {});
    expect(record).not.toHaveBeenCalled();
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
    await act(async () => {});
    expect(record).not.toHaveBeenCalled();
  });

  it("keeps the tick when only the spelling of the same number changes", async () => {
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    typePhone("619-555-0142");
    expect(checkbox()!.checked).toBe(true);
  });

  it("sends what the form held when it was sent, not what it was edited to while sending", async () => {
    let finish: (value: unknown) => void = () => {};
    createInquiry.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    renderForm();
    await showBox();
    fireEvent.click(checkbox()!);
    send();
    typePhone(OTHER);
    await act(async () => finish({ status: "accepted", smsConsent: grant }));
    await sent();
    await waitFor(() => expect(record).toHaveBeenCalledOnce());
    expect(createInquiry.mock.calls[0]![0]).toMatchObject({ phone: SAN_DIEGO });
    expect(record.mock.calls[0]![0]).toMatchObject({ phone: SAN_DIEGO, disclosureVersion: "sms-v1" });
  });
});

describe("a refused inquiry", () => {
  it("shows the error, makes no opt-in call, and lets the visitor send again", async () => {
    for (const [error, message] of [[new RateLimitError("x"), /too many/i], [new ValidationError("x"), /check your name/i], [new UnitfieldError("x"), /could not send/i]] as const) {
      cleanup();
      createInquiry.mockRejectedValueOnce(error);
      renderForm();
      await showBox();
      fireEvent.click(checkbox()!);
      send();
      expect((await screen.findByRole("alert")).textContent).toMatch(message);
    }
    expect(record).not.toHaveBeenCalled();
  });

  it("shows the error when the request fails", async () => {
    createInquiry.mockRejectedValueOnce(new Error("offline"));
    renderForm();
    send();
    expect((await screen.findByRole("alert")).textContent).toMatch(/something went wrong/i);
  });
});
