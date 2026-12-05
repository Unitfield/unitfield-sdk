import { NextResponse } from "next/server";
import { NotFoundError, RateLimitError, ValidationError, type SmsDisclosure } from "@unitfield/sdk";
import { storefront } from "@/lib/storefront";
import { isSameOrigin, usPhone } from "@/lib/sms-consent";

/**
 * Text-message opt-in for the inquiry form. The browser cannot call these API endpoints itself (CORS only covers the storefront API),
 * so the form talks to this route and the route talks to the API with the SDK. The organization is always your site's own: the route
 * reads it from the site, never from the request.
 */
export const dynamic = "force-dynamic";

const CODES: Record<number, string> = { 400: "invalid_request", 403: "forbidden", 404: "not_found", 422: "rejected", 429: "rate_limited", 503: "unavailable" };
const NO_STORE = { "Cache-Control": "no-store" };

const fail = (status: number) => NextResponse.json({ code: CODES[status] ?? "unavailable" }, { status, headers: NO_STORE });

async function organization(): Promise<string> {
  return (await storefront().site.get()).brand.slug;
}

/** `GET /api/sms-consent`: the text to show next to the checkbox. A 404 means texting is not available: hide the checkbox. */
export async function GET() {
  try {
    const disclosure: SmsDisclosure = await storefront().smsConsent.disclosure(await organization());
    return NextResponse.json(disclosure, { headers: NO_STORE });
  } catch (error) {
    // Only "not available" is a 404; anything else is a failure the form may try again.
    return fail(error instanceof NotFoundError ? 404 : 503);
  }
}

/**
 * `POST /api/sms-consent` with `{ phone, disclosureVersion, email? }`: call it only for a ticked box, after the inquiry went through. It
 * answers `204` with no body whatever the number's messaging status is: that status (a STOP, a carrier block) is never shown to a visitor.
 * Only requests from this site's own pages are accepted. That keeps other websites out; it cannot prove an inquiry happened, because the
 * inquiry API answers `202` the same way when its anti-bot check fails. Tying the opt-in to a checked inquiry needs the API to say so.
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return fail(403);
  const body: unknown = await request.json().catch(() => null);
  const input = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  const phone = typeof input?.phone === "string" ? input.phone.trim() : "";
  const disclosureVersion = typeof input?.disclosureVersion === "string" ? input.disclosureVersion.trim() : "";
  if (!phone || !disclosureVersion || !usPhone(phone)) return fail(400);
  const email = typeof input?.email === "string" ? input.email.trim() : "";
  try {
    await storefront().smsConsent.record({ org: await organization(), phone, disclosureVersion, ...(email ? { email } : {}) });
    return new Response(null, { status: 204, headers: NO_STORE });
  } catch (error) {
    if (error instanceof NotFoundError) return fail(404);
    if (error instanceof RateLimitError) return fail(429);
    if (error instanceof ValidationError) return fail(422);
    return fail(503);
  }
}
