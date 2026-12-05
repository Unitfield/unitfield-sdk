import { vi } from "vitest";

export const createInquiry = vi.fn();
export const useUnitfield = () => ({ client: { inquiries: { create: createInquiry } } });
