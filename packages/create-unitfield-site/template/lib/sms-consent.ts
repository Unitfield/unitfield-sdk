/**
 * Pure helpers for the text-message opt-in, used by the inquiry form. The whole opt-in runs in the visitor's browser: the API stores the
 * caller's address and browser as the evidence of the consent, so it must be the visitor's, not your server's.
 */

// North American area codes that are not in the United States or its territories: Canada (the geographic codes, plus the non-geographic 600
// and 622) and the Caribbean and Atlantic countries that share +1. The API's own check is the number plan only, so these pass it; the form
// keeps them out because the Text Messaging Terms cover US mobile numbers only, so only a US number may be offered the box.
const NON_US_AREA_CODES = new Set([
  // Canada
  "204", "226", "236", "249", "250", "257", "263", "289", "306", "343", "354", "365", "367", "368", "382", "403", "416", "418", "428", "431", "437", "438", "450",
  "468", "474", "506", "514", "519", "548", "579", "581", "584", "587", "600", "604", "613", "622", "639", "647", "672", "683", "705", "709", "742", "753", "778",
  "780", "782", "807", "819", "825", "867", "873", "879", "902", "905", "942",
  // Caribbean and Atlantic
  "242", "246", "264", "268", "284", "345", "441", "473", "649", "658", "664", "721", "758", "767", "784", "809", "829", "849", "868", "869", "876",
]);

/**
 * The number as `+1XXXXXXXXXX` when it is a US number (the US territories count), otherwise `null`: a Canadian or Caribbean number is not one. Digits,
 * spaces, dots, dashes and brackets are allowed; letters or any other country code are not.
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
  if (NON_US_AREA_CODES.has(national.slice(0, 3))) return null;
  return `+1${national}`;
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
 * The single-use opt-in token an accepted inquiry carries (`smsConsent.token`) for the wording the visitor ticked, or `null` when no call
 * may be made: the API issued none (it says nothing about the number then), the answer is not well formed, or the token was issued for
 * another wording than the one ticked (the API would refuse it, so nothing is sent).
 */
export function consentTokenFor(answer: unknown, tickedVersion: string): string | null {
  const consent = answer && typeof answer === "object" ? (answer as { smsConsent?: unknown }).smsConsent : null;
  if (!consent || typeof consent !== "object") return null;
  const { token, disclosureVersion } = consent as { token?: unknown; disclosureVersion?: unknown };
  if (typeof token !== "string" || !token.trim()) return null;
  if (typeof disclosureVersion !== "string" || disclosureVersion.trim() !== tickedVersion.trim()) return null;
  return token.trim();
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
