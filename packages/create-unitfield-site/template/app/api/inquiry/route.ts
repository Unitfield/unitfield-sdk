import { NextResponse } from "next/server";
import { RateLimitError, ValidationError } from "@unitfield/sdk";
import { storefront, storefrontUncached } from "@/lib/storefront";
import { consentTokenOf, isSameOrigin, usPhone } from "@/lib/sms-consent";

/**
 * The inquiry form posts here, and this route sends the inquiry to the API from your server. That is what makes the text-message opt-in
 * possible: the API answers an accepted inquiry with a single-use opt-in token (`smsConsent`), and the opt-in call needs it. The token is
 * read here, used once for the opt-in of this same request, and never goes into the answer to the browser, a log or a page.
 * Only requests from this site's own pages are accepted. The organization is always your site's own.
 */
export const dynamic = "force-dynamic";

const CODES: Record<number, string> = { 400: "invalid_request", 403: "forbidden", 429: "rate_limited", 503: "unavailable" };
const NO_STORE = { "Cache-Control": "no-store" };

const fail = (status: number) => NextResponse.json({ code: CODES[status] ?? "unavailable" }, { status, headers: NO_STORE });

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);

/** The opt-in is its own record: the inquiry already stands, so nothing here throws, retries or changes the answer. */
async function recordOptIn(input: { phone: string; version: string; email: string; consentToken: string }): Promise<void> {
  try {
    const org = (await storefront().site.get()).brand.slug;
    await storefrontUncached().smsConsent.record({ org, phone: input.phone, disclosureVersion: input.version, consentToken: input.consentToken, email: input.email });
  } catch (error) {
    // Only the kind of failure is logged: never the number, the email or the token.
    console.error("sms consent failed", error instanceof Error ? error.name : "error");
  }
}

/**
 * `POST /api/inquiry` with the inquiry fields, the Turnstile token and, for a ticked opt-in box, `smsConsent: { version }`. It answers
 * `202 { status: "accepted" }` and nothing else about the opt-in.
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return fail(403);
  const body: unknown = await request.json().catch(() => null);
  const input = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  if (!input || (input.kind !== "contact" && input.kind !== "tour")) return fail(400);
  const phone = text(input.phone);
  const email = text(input.email) ?? "";
  const ticked = input.smsConsent && typeof input.smsConsent === "object" ? text((input.smsConsent as Record<string, unknown>).version) : undefined;
  let answer: unknown;
  try {
    answer = await storefrontUncached().inquiries.create({
      kind: input.kind,
      name: text(input.name) ?? "",
      email,
      turnstileToken: text(input.turnstileToken) ?? "",
      ...(phone ? { phone } : {}),
      ...(text(input.message) ? { message: text(input.message) } : {}),
      ...(text(input.listingPublicId) ? { listingPublicId: text(input.listingPublicId) } : {}),
      ...(Array.isArray(input.preferredTimes) ? { preferredTimes: input.preferredTimes.filter((value): value is string => typeof value === "string") } : {}),
    });
  } catch (error) {
    if (error instanceof RateLimitError) return fail(429);
    if (error instanceof ValidationError || error instanceof TypeError) return fail(400);
    return fail(503);
  }
  // No token, no call: a token is issued only for a verified inquiry with a textable number, and it says nothing else. A box ticked for
  // another wording or a number that cannot be texted is not recorded either.
  const consentToken = consentTokenOf(answer);
  if (ticked && phone && usPhone(phone) && consentToken) await recordOptIn({ phone, version: ticked, email, consentToken });
  return NextResponse.json({ status: "accepted" }, { status: 202, headers: NO_STORE });
}
