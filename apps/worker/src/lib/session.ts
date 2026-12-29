/** Session IDs are bearer-like identifiers until account auth is introduced. */
export function normalizeSessionId(raw: unknown, options: { allowDefault?: boolean } = {}): string | null {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return options.allowDefault === false ? null : "default";
  if (value === "default") return options.allowDefault === false ? null : "default";
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(value)) return null;
  return value;
}

export function sessionScope(raw: unknown): string {
  const normalized = normalizeSessionId(raw);
  if (!normalized) throw new Error("Invalid session identifier. Use 8-64 letters, digits, hyphens or underscores.");
  return normalized;
}
