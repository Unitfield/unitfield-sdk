import { NextResponse } from "next/server";
import { NotFoundError, type SmsDisclosure } from "@unitfield/sdk";
import { storefront } from "@/lib/storefront";

/**
 * The consent text for the inquiry form's text-message opt-in. The browser cannot call the API's consent endpoints itself (CORS only
 * covers the storefront API), so the form reads the text here. The opt-in itself is recorded by `app/api/inquiry/route.ts`, on the server,
 * with the token the inquiry answer carries. The organization is always your site's own: it is read from the site, never from the request.
 */
export const dynamic = "force-dynamic";

const CODES: Record<number, string> = { 404: "not_found", 503: "unavailable" };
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
