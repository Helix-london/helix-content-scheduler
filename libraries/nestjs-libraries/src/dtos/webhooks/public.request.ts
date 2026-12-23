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

// Only exact origins owned by the deployment can extend the built-in API
// list. Configure comma-separated HTTPS origins without credentials, query
// or fragment. Never derive this policy from request headers or tenant data.
const providerOrigins = [
  'https://dev.to', 'https://discord.com', 'https://api.dribbble.com',
  'https://dribbble.com', 'https://graph.facebook.com', 'https://graph.instagram.com',
  'https://api.instagram.com', 'https://mybusiness.googleapis.com',
  'https://mybusinessbusinessinformation.googleapis.com',
  'https://mybusinessaccountmanagement.googleapis.com',
  'https://businessprofileperformance.googleapis.com',
  'https://api.kick.com', 'https://id.kick.com', 'https://api.linkedin.com',
  'https://api.pinterest.com', 'https://api-sandbox.pinterest.com',
  'https://oauth.reddit.com', 'https://www.reddit.com', 'https://api2.skool.com',
  'https://slack.com', 'https://graph.threads.net', 'https://open.tiktokapis.com',
  'https://api.twitch.tv', 'https://id.twitch.tv', 'https://api.vk.ru',
  'https://id.vk.ru', 'https://api.whop.com', 'https://www.googleapis.com',
  'https://api.x.com', 'https://api.tumblr.com', 'https://api.medium.com',
  'https://business-api.tiktok.com', 'https://public.api.bsky.app',
];

function configuredOrigins(config: string | undefined): string[] {
  return (config ?? '').split(',').map(s => s.trim()).filter(Boolean).map(item => {
    const base = parseTarget(item);
    if (base.pathname !== '/' || item.includes('?') || item.includes('#') ||
        base.hostname.includes('*')) throw new Error('Invalid outbound origin');
    return base.origin;
  });
}

type Scope = 'provider' | 'resource' | 'stream';

function storageOrigin(url: URL): string | undefined {
  // Restrict shared application origins to their configured storage subtree.
  for (const [setting, suffix] of [
    [process.env.FRONTEND_URL, '/uploads/'],
    [process.env.CLOUDFLARE_BUCKET_URL, '/'],
  ] as const) {
    if (!setting || !setting.startsWith('https://')) continue;
    const base = parseTarget(setting);
    if (url.origin !== base.origin || base.search || base.hash) continue;
    const path = base.pathname.endsWith('/') ? base.pathname.slice(0, -1) : base.pathname;
    if (url.pathname.startsWith(path + suffix) && !/%(2f|5c|25)/i.test(url.pathname)) {
      return base.origin;
    }
  }
}

async function checkedPublicUrl(value: unknown, scope: Scope): Promise<URL> {
  const input = parseTarget(value);
  const allowed = scope === 'provider'
    ? [...providerOrigins, ...configuredOrigins(process.env.SCHEDULER_REQUEST_ORIGINS)]
    : configuredOrigins(scope === 'stream'
        ? process.env.SCHEDULER_MEDIA_ORIGINS
        : process.env.SCHEDULER_RESOURCE_ORIGINS);
  const origin = allowed.find(item => item === input.origin) ??
    (scope !== 'provider' ? storageOrigin(input) : undefined);
  if (!origin) throw new Error('Unapproved outbound origin');

  // Construct from the approved origin, setting path and query as URL
  // components so neither can be interpreted as a second authority.
  const target = new URL(origin);
  target.pathname = input.pathname;
  target.search = input.search;
  if (target.origin !== origin || !(await isSafePublicHttpsUrl(target.href))) {
    throw new Error('Blocked target');
  }
  return target;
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
  const target = await checkedPublicUrl(value, 'provider');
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
  options: {
    method?: 'GET' | 'HEAD';
    signal?: AbortSignal;
    headers?: Record<string, string>;
    stream?: boolean;
  } = {}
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
    const target = await checkedPublicUrl(value, options.stream ? 'stream' : 'resource');
    if (options.stream && !target.pathname.toLowerCase().endsWith('.mp4')) {
      throw new Error('Invalid media path');
    }
    const response = await fetch(target, init);
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    await response.body?.cancel();
    if (!location) throw new Error('Missing redirect target');
    value = new URL(location, target).href;
  }
  throw new Error('Too many redirects');
}
