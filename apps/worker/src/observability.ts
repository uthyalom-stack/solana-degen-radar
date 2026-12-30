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
      input.name.slice(0, 120),
      input.message.slice(0, 2000),
      input.stack ? input.stack.slice(0, 6000) : null,
      input.route ? input.route.slice(0, 240) : null,
      input.jobName ? input.jobName.slice(0, 120) : null,
      JSON.stringify(input.metadata || {}),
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
