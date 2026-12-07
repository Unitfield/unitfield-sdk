import { vi } from "vitest";

// The three storefront calls the inquiry form makes, as mocks the tests steer. The form reaches them through `useUnitfield()` (test/stubs/unitfield-react.ts).
export const disclosure = vi.fn();
export const record = vi.fn();
export const createInquiry = vi.fn();
export const client = { smsConsent: { disclosure, record }, inquiries: { create: createInquiry } };
