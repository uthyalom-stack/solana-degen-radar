export interface OperationalErrorInput {
  scope: "api" | "scheduled" | "provider" | "database";
  name: string;
  message: string;
  stack?: string | null;
  route?: string | null;
  jobName?: string | null;
  metadata?: Record<string, unknown>;
  occurredAt?: string;
}

function redactSensitiveText(value: string, maxLength: number): string {
  return value
    .replace(/(https?:\/\/[^\s"'<>?#]+)\?[^\s"'<>#]*/gi, "$1?[redacted]")
    .replace(/\b(authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password)\b(\s*[:=]\s*)(?:Bearer\s+)?([^\s,;]+)/gi, "$1$2[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, "Bearer [redacted]")
    .slice(0, maxLength);
}

function redactMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactMetadata);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        /authorization|api[_-]?key|token|secret|password/i.test(key)
          ? "[redacted]"
          : redactMetadata(item),
      ]),
    );
  }
  return typeof value === "string" ? redactSensitiveText(value, 4000) : value;
}

/**
 * Persist actionable operational failures without retaining request bodies,
 * authorization headers, or query-string secrets. Logging must never take down
 * the request/job that it is observing.
 */
export async function recordOperationalError(
  db: D1Database,
  input: OperationalErrorInput,
): Promise<void> {
  const occurredAt = input.occurredAt || new Date().toISOString();
  try {
    await db.prepare(
      `INSERT INTO operational_errors
        (id,scope,name,message,stack,route,job_name,metadata_json,created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ).bind(
      crypto.randomUUID(),
      input.scope,
      redactSensitiveText(input.name, 120),
      redactSensitiveText(input.message, 2000),
      input.stack ? redactSensitiveText(input.stack, 6000) : null,
      input.route ? input.route.slice(0, 240) : null,
      input.jobName ? input.jobName.slice(0, 120) : null,
      JSON.stringify(redactMetadata(input.metadata || {})),
      occurredAt,
    ).run();

    // Bounded retention: keep the latest 30 days, not an unbounded error log.
    await db.prepare(
      "DELETE FROM operational_errors WHERE created_at < datetime('now','-30 days')",
    ).run();
  } catch (loggingError) {
    console.error("Unable to persist operational error:", loggingError);
  }
}
