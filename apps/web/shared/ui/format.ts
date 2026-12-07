import type { Locale } from "../i18n/config";

export function decimalParts(value: string) {
  const match = value.match(/^([+-]?)(\d+)(?:\.(\d+))?$/);
  if (!match) return null;
  return { sign: match[1] === "-" ? -1 : 1, whole: match[2], fraction: match[3] ?? "" };
}

export function compareDecimals(left: string, right: string) {
  const leftParts = decimalParts(left);
  const rightParts = decimalParts(right);
  if (!leftParts || !rightParts) return null;
  const scale = Math.max(leftParts.fraction.length, rightParts.fraction.length);
  const leftValue = BigInt(`${leftParts.whole}${leftParts.fraction.padEnd(scale, "0")}`) * BigInt(leftParts.sign);
  const rightValue = BigInt(`${rightParts.whole}${rightParts.fraction.padEnd(scale, "0")}`) * BigInt(rightParts.sign);
  return leftValue === rightValue ? 0 : leftValue < rightValue ? -1 : 1;
}

export function isZeroDecimal(value: string) {
  const parts = decimalParts(value);
  return Boolean(parts && /^0+$/.test(`${parts.whole}${parts.fraction}`));
}

export function isWithinTolerance(difference: string, tolerance: string) {
  const parts = decimalParts(difference);
  if (!parts) return false;
  const absoluteDifference = `${parts.whole}${parts.fraction ? `.${parts.fraction}` : ""}`;
  const comparison = compareDecimals(absoluteDifference, tolerance);
  return comparison !== null && comparison <= 0;
}

export function formatMoneyLabel(value: string | null | undefined, currency: string, maximumFractionDigits: number, locale: Locale) {
  if (value === null || value === undefined) return "—";
  if (!decimalParts(value)) return "—";
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: Math.min(2, maximumFractionDigits),
    maximumFractionDigits,
  }).format(value as unknown as number);
}

export function formatDateLabel(value: string, includeTime: boolean, locale: Locale) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    ...(includeTime ? { timeStyle: "short" as const } : {}),
    timeZone: "UTC",
  }).format(new Date(value));
}
