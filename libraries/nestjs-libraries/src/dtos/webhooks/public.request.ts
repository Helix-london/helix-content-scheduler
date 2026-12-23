import { isSafePublicHttpsUrl } from './webhook.url.validator';
import { ssrfSafeDispatcher } from './ssrf.safe.dispatcher';

// These entry points process external data even on self-hosted instances.
// They always require public HTTPS, including when other clients opt out.
function parseTarget(value: unknown): URL {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) ||
      /[\s\\\x00-\x1f\x7f]/.test(value)) throw new Error('Invalid target');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Invalid target');
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password ||
      url.port || url.hash) throw new Error('Invalid target');
  return url;
}

export async function checkedPublicUrl(value: unknown): Promise<URL> {
  const url = parseTarget(value);
  if (!(await isSafePublicHttpsUrl(url.href))) throw new Error('Blocked target');
  return url;
}

// Bind a trusted API path to a validated self-hosted installation.
// WordPress can be installed in a subdirectory.
export function serviceEndpoint(base: unknown, path: string): string {
  const site = parseTarget(base);
  if (site.href.includes('?') || site.href.includes('#') || !path.startsWith('/') || path.startsWith('//') ||
      path.includes('\\')) throw new Error('Invalid service endpoint');
  let end = site.pathname.length;
  while (end > 0 && site.pathname[end - 1] === '/') end--;
  const prefix = site.pathname.slice(0, end);
  const target = new URL(site.origin + prefix + path);
  if (target.origin !== site.origin || !target.pathname.startsWith(prefix + '/') || target.hash) {
    throw new Error('Invalid service endpoint');
  }
  return target.href;
}

export function numericProviderId(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value)) value = String(value);
  if (typeof value !== 'string' || !/^[0-9]{1,32}$/.test(value)) {
    throw new Error('Invalid provider identifier');
  }
  return value;
}

// Never forward credentials, POST bodies or a caller's custom dispatcher
// to a redirected host. Validate the resolved addresses again at connection.
export async function publicRequest(value: string, options: RequestInit = {}) {
  const target = await checkedPublicUrl(value);
  const init = {
    ...options,
    signal: options.signal ?? AbortSignal.timeout(60000),
    redirect: 'error' as const,
    dispatcher: ssrfSafeDispatcher,
  };
  return fetch(target, init);
}

// Only uncredentialed media/feed reads may follow a redirect. Carry a small
// allowlist of headers and the original deadline across validated hops.
export async function publicResource(
  value: string,
  options: { method?: 'GET' | 'HEAD'; signal?: AbortSignal; headers?: Record<string, string> } = {}
) {
  const headers = new Headers();
  for (const [key, val] of Object.entries(options.headers ?? {})) {
    if (!['range', 'accept', 'accept-encoding', 'user-agent'].includes(key.toLowerCase())) {
      throw new Error('Invalid resource request');
    }
    headers.set(key, val);
  }
  const init = {
    method: options.method === 'HEAD' ? 'HEAD' : 'GET',
    headers,
    signal: options.signal ?? AbortSignal.timeout(60000),
    redirect: 'manual' as const,
    dispatcher: ssrfSafeDispatcher,
  };
  for (let hop = 0; hop <= 5; hop++) {
    const target = await checkedPublicUrl(value);
    const response = await fetch(target, init);
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location) throw new Error('Missing redirect target');
    value = new URL(location, target).href;
  }
  throw new Error('Too many redirects');
}
