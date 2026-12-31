const TOKEN_KEY = 'cafaas_admin_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const DEFAULT_TIMEOUT_MS = 45_000;
const RETRYABLE_STATUSES = new Set([502, 503, 504, 429]);

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export async function apiFetch<T = Record<string, unknown>>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getToken();
  const method = (options.method ?? 'GET').toUpperCase();
  const maxAttempts = method === 'GET' ? 3 : 1;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    try {
      const res = await fetch(path, {
        ...options,
        signal: options.signal ?? controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(options.headers ?? {}),
        },
      });
      const text = await res.text();
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(text);
      } catch {
        json = { error: text };
      }
      if (!res.ok) {
        const err = new ApiError(String(json.error ?? `HTTP ${res.status}`), res.status);
        if (attempt < maxAttempts && RETRYABLE_STATUSES.has(res.status)) {
          lastError = err;
          await sleep(700 * attempt);
          continue;
        }
        throw err;
      }
      return json as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      lastError = new ApiError(
        isAbort
          ? 'Server-ku waqtigii loogu talagalay kuma soo jawaabin. Hubi internet-kaaga ama sug wax yar.'
          : 'Lama xiriiri karo server-ka. Hubi Wi-Fi ama Mobile Data-gaaga.',
        isAbort ? 408 : 0,
      );
      if (attempt < maxAttempts) {
        await sleep(700 * attempt);
        continue;
      }
    } finally {
      window.clearTimeout(timer);
    }
  }

  throw lastError ?? new ApiError('Khalad shabakad ah.', 0);
}
