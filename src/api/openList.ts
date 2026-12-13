import { fetch } from 'expo/fetch';
import { untilAborted } from './deadline';

export interface OpenListEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size?: number;
  modified?: string;
}

interface OpenListPage {
  items: OpenListEntry[];
  page: number;
  total: number;
  hasMore: boolean;
}

export class OpenListError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message);
    this.name = 'OpenListError';
  }
}

const PAGE_SIZE = 100;
const REQUEST_TIMEOUT_MS = 15_000;

function httpUrl(input: string, base?: string): URL {
  try {
    const url = new URL(input, base);
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.hostname && !url.username && !url.password) return url;
  } catch { /* The caller only receives a neutral application error. */ }
  throw new OpenListError('Invalid OpenList address');
}

export function normalizeOpenListAddress(input: string): string {
  const url = httpUrl(input.trim());
  if (url.search || url.hash) throw new OpenListError('Invalid OpenList address');
  return url.toString().replace(/\/+$/, '');
}

function validComponent(value: string): boolean {
  if (!value || value === '.' || value === '..' || /[\\/\u0000-\u001f]/u.test(value)) return false;
  try { encodeURIComponent(value); return true; } catch { return false; }
}

export function normalizeOpenListPath(input: string): string {
  if (!input.startsWith('/') || input.length > 4096) throw new OpenListError('Invalid OpenList path');
  const parts = input.split('/').filter(Boolean);
  if (!parts.every(validComponent)) throw new OpenListError('Invalid OpenList path');
  return `/${parts.join('/')}`;
}

function statusError(code: number): OpenListError {
  if (code === 401) return new OpenListError('OpenList authentication failed', code);
  if (code === 403) return new OpenListError('OpenList access denied', code);
  if (code === 404) return new OpenListError('OpenList path not found', code);
  return new OpenListError('OpenList request failed', code);
}

async function request<T>(baseUrl: string, method: string, body: object, token?: string, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw new OpenListError('OpenList request cancelled');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
  try {
    const read = async () => {
      const response = await fetch(`${baseUrl}/api/${method}`, {
        method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}) },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw statusError(response.status);
      const data = await response.json() as { code?: number; data?: T } | null;
      if (!data || typeof data.code !== 'number') throw new OpenListError('Invalid OpenList response');
      if (data.code !== 200) throw statusError(data.code);
      return data.data as T;
    };
    return await Promise.race([read(), untilAborted(controller.signal)]);
  } catch (error) {
    if (signal?.aborted) throw new OpenListError('OpenList request cancelled');
    if (controller.signal.aborted) throw new OpenListError('OpenList request timed out');
    if (error instanceof OpenListError) throw error;
    throw new OpenListError('Could not reach the OpenList server');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function entry(raw: { name?: string; is_dir?: boolean; size?: number; modified?: string }, path: string): OpenListEntry {
  if (!raw || typeof raw.name !== 'string' || !validComponent(raw.name) || typeof raw.is_dir !== 'boolean') {
    throw new OpenListError('Invalid OpenList directory entry');
  }
  return {
    name: raw.name, isDirectory: raw.is_dir, path: normalizeOpenListPath(`${path}/${raw.name}`),
    size: Number.isSafeInteger(raw.size) && raw.size! >= 0 ? raw.size : undefined,
    modified: typeof raw.modified === 'string' && Number.isFinite(Date.parse(raw.modified)) ? raw.modified : undefined,
  };
}

export function createOpenListClient(baseUrl: string, username?: string, password?: string) {
  const origin = normalizeOpenListAddress(baseUrl);
  let token: string | undefined;
  let loggingIn: Promise<string> | undefined;

  async function authenticate(signal?: AbortSignal): Promise<string | undefined> {
    if (signal?.aborted) throw new OpenListError('OpenList request cancelled');
    if (!username || token) return token;
    if (!loggingIn) {
      loggingIn = request<{ token?: string }>(origin, 'auth/login', { username, password }).then((reply) => {
        const value = reply?.token;
        if (typeof value !== 'string' || !value || /[\r\n]/.test(value)) throw new OpenListError('Invalid OpenList login response');
        token = value;
        return value;
      }).finally(() => { loggingIn = undefined; });
    }
    if (!signal) return loggingIn;
    // A cancelled browse must not cancel the sign-in awaited by another request.
    let abort: (() => void) | undefined;
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => reject(new OpenListError('OpenList request cancelled'));
      signal.addEventListener('abort', abort, { once: true });
    });
    try { return await Promise.race([loggingIn, cancelled]); }
    finally { if (abort) signal.removeEventListener('abort', abort); }
  }

  async function authenticated<T>(method: string, body: object, signal?: AbortSignal): Promise<T> {
    const sent = await authenticate(signal);
    try { return await request<T>(origin, method, body, sent, signal); }
    catch (error) {
      if (!username || !(error instanceof OpenListError) || error.code !== 401) throw error;
      if (token === sent) token = undefined;
      return request<T>(origin, method, body, await authenticate(signal), signal);
    }
  }

  return {
    async list(path: string, page: number, signal?: AbortSignal): Promise<OpenListPage> {
      if (!Number.isSafeInteger(page) || page < 1 || page > 10_000) throw new OpenListError('Invalid OpenList page');
      const directory = normalizeOpenListPath(path);
      const value = await authenticated<{ content?: Parameters<typeof entry>[0][] | null; total?: number }>(
        'fs/list', { path: directory, password: '', page, per_page: PAGE_SIZE, refresh: false }, signal,
      );
      const items = value?.content;
      const total = value?.total;
      if (total === undefined || !Number.isSafeInteger(total) || total < 0 || (items == null ? total !== 0 : !Array.isArray(items))) {
        throw new OpenListError('Invalid OpenList directory response');
      }
      const entries = (items ?? []).map((row) => entry(row, directory));
      const read = (page - 1) * PAGE_SIZE + entries.length;
      if (entries.length > total || (entries.length === 0 && read < total)) throw new OpenListError('Incomplete OpenList directory response');
      return { items: entries, page, total, hasMore: read < total };
    },

    async stream(path: string, signal?: AbortSignal): Promise<string> {
      const file = normalizeOpenListPath(path);
      const value = await authenticated<{ is_dir?: boolean; sign?: string; raw_url?: string }>(
        'fs/get', { path: file, password: '', refresh: false }, signal,
      );
      if (!value || value.is_dir !== false) throw new OpenListError('OpenList file is unavailable');
      if (typeof value.raw_url === 'string' && value.raw_url.trim()) return httpUrl(value.raw_url, `${origin}/`).toString();
      const encoded = file.split('/').map(encodeURIComponent).join('/');
      const sign = typeof value.sign === 'string' && value.sign ? `?${new URLSearchParams({ sign: value.sign })}` : '';
      return `${origin}/d${encoded}${sign}`;
    },
  };
}
