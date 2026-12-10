export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const DB_STATUS_EVENT = 'cablenet:db-status';

function notifyDatabaseStatus(errorMessage: string | null): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<string | null>(DB_STATUS_EVENT, { detail: errorMessage }));
}

export function subscribeDatabaseStatus(listener: (errorMessage: string | null) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (evt: Event) => {
    listener((evt as CustomEvent<string | null>).detail ?? null);
  };
  window.addEventListener(DB_STATUS_EVENT, handler);
  return () => window.removeEventListener(DB_STATUS_EVENT, handler);
}

const FALLBACK_TOKEN_KEY = 'cablenet_iframe_session_fallback';

export function getFallbackSessionToken(): string | null {
  try {
    return sessionStorage.getItem(FALLBACK_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setFallbackSessionToken(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(FALLBACK_TOKEN_KEY, token);
    else sessionStorage.removeItem(FALLBACK_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'CableNet-Client');
  const fallbackToken = getFallbackSessionToken();
  if (fallbackToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${fallbackToken}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    if (res.status === 401 && url !== '/api/auth/login') {
      setFallbackSessionToken(null);
    }
    let msg = `Request failed (${res.status})`;
    let code: string | undefined;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
      if (data?.code) code = String(data.code);
    } catch {
      // ignore non-json error body
    }
    if (res.status === 503 || code === 'DATABASE_UNAVAILABLE') {
      notifyDatabaseStatus(msg);
    }
    throw new ApiError(msg, res.status, code);
  }

  notifyDatabaseStatus(null);

  if (res.status === 204) {
    return undefined as T;
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      return (await res.json()) as T;
    } catch {
      throw new ApiError('Server returned invalid JSON response.', res.status);
    }
  }

  const text = await res.text();
  if (!text) {
    return undefined as T;
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    const trimmed = text.trim().toLowerCase();
    if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
      throw new ApiError(
        'Server returned an HTML response instead of API JSON. Please wait a moment and retry.',
        res.status
      );
    }
    throw new ApiError('Unexpected response from server. Please refresh or sign in again.', res.status);
  }
}

export async function downloadFile(url: string, fallbackFilename: string): Promise<void> {
  const headers: Record<string, string> = { 'X-Requested-With': 'CableNet-Client' };
  const fallbackToken = getFallbackSessionToken();
  if (fallbackToken) {
    headers.Authorization = `Bearer ${fallbackToken}`;
  }
  const res = await fetch(url, {
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    let msg = 'Download failed';
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') || '';
  const match = disp.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackFilename;

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}
