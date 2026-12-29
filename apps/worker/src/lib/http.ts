export class ProviderHttpError extends Error {
  readonly provider: string;
  readonly status: number | null;
  readonly retryable: boolean;
  readonly attempts: number;

  constructor(
    message: string,
    provider: string,
    status: number | null,
    retryable: boolean,
    attempts: number,
  ) {
    super(message);
    this.provider = provider;
    this.status = status;
    this.retryable = retryable;
    this.attempts = attempts;
  }
}

export interface FetchOptions {
  provider: string;
  timeoutMs?: number;
  retries?: number;
  retryStatuses?: number[];
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function retryDelayMs(response: Response | null, attempt: number): number {
  const retryAfter = response?.headers.get("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(15_000, seconds * 1000);
    const at = Date.parse(retryAfter);
    if (Number.isFinite(at)) return Math.min(15_000, Math.max(0, at - Date.now()));
  }
  return Math.min(8_000, 400 * 2 ** attempt);
}

/**
 * Fetch with a hard timeout and bounded retries. Non-retryable HTTP responses
 * are returned to the caller so provider-specific error semantics stay visible.
 */
export async function fetchWithRetry(
  input: string,
  init: RequestInit = {},
  options: FetchOptions,
): Promise<Response> {
  const retries = options.retries ?? 2;
  const retryStatuses = options.retryStatuses ?? [408, 425, 429, 500, 502, 503, 504];
  const timeoutMs = options.timeoutMs ?? 12_000;
  let lastError: unknown = null;
  let lastResponse: Response | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(input, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!retryStatuses.includes(response.status) || attempt === retries) {
        return response;
      }
      lastResponse = response;
      await sleep(retryDelayMs(response, attempt));
    } catch (error) {
      lastError = error;
      if (attempt === retries) break;
      await sleep(retryDelayMs(null, attempt));
    }
  }

  if (lastResponse) return lastResponse;
  throw new ProviderHttpError(
    `${options.provider} request failed after ${retries + 1} attempts: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    options.provider,
    null,
    true,
    retries + 1,
  );
}

export async function fetchJson<T>(
  input: string,
  init: RequestInit,
  options: FetchOptions,
): Promise<{ data: T | null; response: Response; errorText: string | null }> {
  const response = await fetchWithRetry(input, init, options);
  const text = await response.text();
  let data: T | null = null;
  try {
    data = text ? (JSON.parse(text) as T) : null;
  } catch {
    data = null;
  }
  return { data, response, errorText: response.ok ? null : text.slice(0, 500) };
}
