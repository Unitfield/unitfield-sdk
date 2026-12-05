export class UnitfieldError extends Error {}
export class NotFoundError extends UnitfieldError {}
export class RateLimitError extends UnitfieldError {}
export class ValidationError extends UnitfieldError {}
export const isUnitfieldError = (error: unknown) => error instanceof UnitfieldError;
export type SmsDisclosure = { version: string; text: string; links: { label: string; url: string }[] };
