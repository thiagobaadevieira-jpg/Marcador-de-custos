import { createClient } from '@supabase/supabase-js';

const supabaseUrl = new URL(import.meta.env.VITE_SUPABASE_URL as string);
const authStorageKey = 'sb-' + supabaseUrl.hostname.split('.')[0] + '-auth-token';
const authNetworkTimeout = 7_000;

export class AuthWaitTimeout extends Error {
  constructor() { super('Authentication request timed out'); this.name = 'AuthWaitTimeout'; }
}

export async function waitForAuth<T>(request: Promise<T>, timeoutMs = 9_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AuthWaitTimeout()), timeoutMs);
  });
  try { return await Promise.race([request, deadline]); }
  finally { clearTimeout(timer); }
}

const fetchWithAuthDeadline: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin !== supabaseUrl.origin || !url.pathname.startsWith('/auth/v1/')) {
    return fetch(input, init);
  }
  const caller = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const controller = new AbortController();
  if (caller?.aborted) controller.abort();
  const cancel = () => controller.abort();
  caller?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, authNetworkTimeout);
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    if (response.body === null) return response;
    // Keep the deadline active while receiving the small authentication response.
    return new Response(await response.arrayBuffer(), { status: response.status, statusText: response.statusText, headers: response.headers });
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener('abort', cancel);
  }
};

export function hasLocalAuthSession(): boolean {
  try { return Boolean(localStorage.getItem(authStorageKey)); } catch { return false; }
}

// Offline fallback: remove only this application's saved authentication, not its expense cache or pending queue.
export function clearLocalAuthSession(): void {
  for (const key of [authStorageKey, authStorageKey + '-code-verifier', authStorageKey + '-user']) {
    try { localStorage.removeItem(key); } catch { /* Storage unavailable. */ }
  }
}

export const supabase = createClient(
  supabaseUrl.href,
  import.meta.env.VITE_SUPABASE_ANON_KEY as string,
  { global: { fetch: fetchWithAuthDeadline }, auth: { storageKey: authStorageKey } },
);
