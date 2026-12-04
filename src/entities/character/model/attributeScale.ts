/**
 * Attribute scale 1–100 from hours (docs/ai-context/attributes.md) — the copy of the SQL functions
 * _attribute_value_for_hours / _hours_for_attribute_value (migration 20261205120000).
 * A quest gives its hours to the skill's primary attribute × 1.0 and to the secondary × 0.5.
 */

export const ATTRIBUTE_MAX_VALUE = 100;
export const PRIMARY_ATTRIBUTE_WEIGHT = 1;
export const SECONDARY_ATTRIBUTE_WEIGHT = 0.5;

/** value = least(100, 1 + floor(sqrt(10 × hours))) */
export function attributeValueForHours(hours: number): number {
  const h = Math.max(0, Number.isFinite(hours) ? hours : 0);
  // 10 × h rounded to 1e-9: float noise (240.1 × 10 = 2401.0000000000005) must not move the floor
  const tenH = Math.round(h * 10 * 1e9) / 1e9;
  return Math.min(ATTRIBUTE_MAX_VALUE, 1 + Math.floor(Math.sqrt(tenH) + 1e-9));
}

/** The hours at which the value `n` is reached: (n − 1)² / 10 */
export function hoursForAttributeValue(n: number): number {
  const v = Math.max(1, Math.min(ATTRIBUTE_MAX_VALUE, Math.floor(n)));
  return ((v - 1) * (v - 1)) / 10;
}

export interface AttributeProgress {
  value: number;
  /** 0..1 — the share of the way from the current value to the next */
  fraction: number;
  /** hours still needed for value + 1 (0 at 100) */
  hoursToNext: number;
}

export function attributeProgress(hours: number): AttributeProgress {
  const value = attributeValueForHours(hours);
  if (value >= ATTRIBUTE_MAX_VALUE) return { value, fraction: 1, hoursToNext: 0 };
  const from = hoursForAttributeValue(value);
  const to = hoursForAttributeValue(value + 1);
  const fraction = Math.min(1, Math.max(0, (hours - from) / (to - from)));
  return { value, fraction, hoursToNext: Math.max(0, to - hours) };
}

/** «25 мин» / «1 ч 30 мин» / «12 ч» — the time left to the next value */
export function formatHoursLeft(hours: number): string {
  // float noise first: (1.6 − 1) × 60 = 36.000000000000004 must stay 36, not ceil to 37
  const minutes = Math.max(1, Math.ceil(Math.round(hours * 60 * 1e6) / 1e6));
  if (minutes < 60) return `${minutes} мин`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h >= 10 || m === 0) return `${Math.round(minutes / 60)} ч`;
  return `${h} ч ${m} мин`;
}
