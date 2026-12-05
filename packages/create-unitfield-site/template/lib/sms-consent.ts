/**
 * Pure helpers for the text-message opt-in. The inquiry form (browser) and `app/api/inquiry/route.ts` (server) both use them, so
 * a number is judged the same way in both places.
 */

// North American area codes that are not in the United States or Canada (Caribbean countries share +1). The API's own check is the
// number plan only, so these pass it; the form and the route keep them out because only US and Canadian numbers may be offered the box.
const OTHER_NANP_AREA_CODES = new Set([
  "242", "246", "264", "268", "284", "345", "441", "473", "649", "658", "664", "721", "758", "767", "784", "809", "829", "849", "868", "869", "876",
]);

/**
 * The number as `+1XXXXXXXXXX` when it is a US or Canadian number, otherwise `null`. Digits, spaces, dots, dashes and brackets are
 * allowed; letters or any other country code are not.
 */
export function usPhone(value: string): string | null {
  const text = value.trim();
  if (!/^\+?[\d\s().-]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, "");
  const withCountryCode = digits.length === 11 && digits.startsWith("1");
  // A leading + names a country: only +1 is North America.
  if (text.startsWith("+") && !withCountryCode) return null;
  const national = withCountryCode ? digits.slice(1) : digits;
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(national)) return null;
  if (OTHER_NANP_AREA_CODES.has(national.slice(0, 3))) return null;
  return `+1${national}`;
}

/**
 * Whether a browser request came from this site itself: the `Origin` header must be present and be the same scheme, host and port as the
 * site's own address. A missing, `null` or malformed `Origin` is never the site. Behind a proxy the address the visitor used is in the
 * forwarded headers, so those win over the URL the server was reached at.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    const own = new URL(request.url);
    const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host") || own.host;
    const protocol = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || own.protocol.replace(/:$/, "");
    return new URL(origin).origin === new URL(`${protocol}://${host}`).origin;
  } catch {
    return false;
  }
}

export type Ticked = { phone: string; version: string };

/**
 * What to record after an inquiry: the box counts only for the number it was ticked for and the wording it was ticked next to. A box ticked
 * for one number never covers another, and nothing is recorded once the wording changed.
 */
export function consentToRecord(ticked: Ticked | null, phone: string, shownVersion: string | null): Ticked | null {
  const normalized = usPhone(phone);
  if (!ticked || !normalized || !shownVersion) return null;
  return ticked.phone === normalized && ticked.version === shownVersion ? ticked : null;
}

/**
 * The single-use opt-in token an accepted inquiry carries (`smsConsent.token`), or `null` when the API issued none (it says nothing about the
 * number then) or the answer is not well formed. Server side only: the token never goes to a browser.
 */
export function consentTokenOf(answer: unknown): string | null {
  const consent = answer && typeof answer === "object" ? (answer as { smsConsent?: unknown }).smsConsent : null;
  const token = consent && typeof consent === "object" ? (consent as { token?: unknown }).token : null;
  return typeof token === "string" && token.trim() ? token.trim() : null;
}

/** The consent text as the API serves it, or `null` when it is not usable (an unusable text is never shown). */
export type Disclosure = { version: string; text: string; links: { label: string; url: string }[] };

export function parseDisclosure(body: unknown): Disclosure | null {
  if (!body || typeof body !== "object") return null;
  const { version, text, links } = body as Record<string, unknown>;
  if (typeof version !== "string" || !version.trim() || typeof text !== "string" || !text.trim() || !Array.isArray(links)) return null;
  const safe: Disclosure["links"] = [];
  for (const link of links) {
    const { label, url } = (link ?? {}) as Record<string, unknown>;
    if (typeof label !== "string" || typeof url !== "string") return null;
    try {
      if (!/^https?:$/.test(new URL(url).protocol)) return null;
    } catch {
      return null;
    }
    safe.push({ label, url });
  }
  return { version, text, links: safe };
}
