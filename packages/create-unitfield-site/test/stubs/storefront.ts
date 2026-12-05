import { vi } from "vitest";

export const siteGet = vi.fn();
export const disclosure = vi.fn();
export const record = vi.fn();
export const storefront = () => ({ site: { get: siteGet }, smsConsent: { disclosure, record } });
