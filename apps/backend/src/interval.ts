/**
 * Parses a periodic-task interval in milliseconds from an env value.
 *
 * @param value - Raw env value, or undefined to use the default.
 * @param defaultMs - Interval used for missing or invalid values.
 * @returns The interval in milliseconds; 0 disables the task. Empty,
 * non-numeric, negative, fractional, and over-ceiling values fall back
 * to `defaultMs`: above the `setInterval` ceiling Node clamps to 1 ms,
 * which would spin instead of waiting.
 */
export function parseIntervalMs(value: string | undefined, defaultMs: number): number {
  if (value === undefined || value.trim() === "") {
    return defaultMs;
  }
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 2_147_483_647 ? parsed : defaultMs;
}
