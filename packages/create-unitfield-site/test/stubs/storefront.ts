import { vi } from "vitest";

export const siteGet = vi.fn();
export const disclosure = vi.fn();
export const record = vi.fn();
export const createInquiry = vi.fn();
const client = () => ({ site: { get: siteGet }, smsConsent: { disclosure, record }, inquiries: { create: createInquiry } });
export const storefront = client;
export const storefrontUncached = client;
