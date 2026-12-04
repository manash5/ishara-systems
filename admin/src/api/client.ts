import type { Paged, Session } from "./types";

export const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? "/api/v1";
const REFRESH_KEY = "ishara.admin.refresh";

/** An API error with the backend's message, HTTP status and optional `code`. */
export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

/**
 * Tokens: the access token lives only in memory; the refresh token in sessionStorage (gone when the tab closes).
 * A 401 triggers one shared refresh and one retry, like the app's AuthInterceptor.
 */
class TokenStore {
  access: string | null = null;
  private listeners = new Set<() => void>();

  get refresh(): string | null {
    return sessionStorage.getItem(REFRESH_KEY);
  }

  save(s: Session) {
    this.access = s.accessToken;
    sessionStorage.setItem(REFRESH_KEY, s.refreshToken);
  }

  clear() {
    this.access = null;
    sessionStorage.removeItem(REFRESH_KEY);
    this.listeners.forEach((l) => l());
  }

  /** Called when the session ends on its own (refresh refused). */
  onCleared(l: () => void): () => void {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  }
}

export const tokens = new TokenStore();

interface Envelope<T> {
  status: number;
  success: boolean;
  message: string;
  data: T;
  meta?: Paged<unknown>["meta"];
  code?: string;
}

async function send<T>(path: string, init: RequestInit, auth: boolean): Promise<Envelope<T>> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  headers.set("X-Device-Name", "Ishara admin (web)");
  if (auth && tokens.access) headers.set("Authorization", `Bearer ${tokens.access}`);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, "Can't reach the Ishara API. Is the backend running?");
  }
  const body = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!res.ok || !body) throw new ApiError(res.status, body?.message ?? `Request failed (${res.status})`, body?.code);
  return body;
}

let refreshing: Promise<boolean> | null = null;

/** Rotates the refresh token once; concurrent callers share the same attempt. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    const refreshToken = tokens.refresh;
    if (!refreshToken) return false;
    try {
      const { data } = await send<Session>("/auth/refresh", { method: "POST", body: JSON.stringify({ refreshToken }) }, false);
      tokens.save(data);
      return true;
    } catch {
      tokens.clear();
      return false;
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function authed<T>(path: string, init: RequestInit = {}): Promise<Envelope<T>> {
  try {
    return await send<T>(path, init, true);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && (await refreshSession())) return send<T>(path, init, true);
    throw err;
  }
}

export const api = {
  async get<T>(path: string): Promise<T> {
    return (await authed<T>(path)).data;
  },
  async page<T>(path: string): Promise<Paged<T>> {
    const body = await authed<T[]>(path);
    return { data: body.data, meta: body.meta! };
  },
  async patch<T>(path: string, body: unknown): Promise<T> {
    return (await authed<T>(path, { method: "PATCH", body: JSON.stringify(body) })).data;
  },
  async del<T>(path: string): Promise<T> {
    return (await authed<T>(path, { method: "DELETE" })).data;
  },
  async login(email: string, password: string): Promise<Session> {
    const { data } = await send<Session>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }, false);
    tokens.save(data);
    return data;
  },
  /** Revokes this session on the server (refreshing once if the access token expired), then forgets it. */
  async logout(): Promise<void> {
    await authed<null>("/auth/logout", { method: "POST" }).catch(() => undefined);
    tokens.clear();
  },
};

/** `?a=1&b=x` from the defined, non-empty values. */
export function query(params: Record<string, string | number | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
}
