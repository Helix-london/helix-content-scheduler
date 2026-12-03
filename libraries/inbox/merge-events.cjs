'use strict';

const KINDS = new Set(['comment', 'story_reply', 'message', 'email']);
const PROVIDERS = new Set(['instagram', 'facebook', 'email']);

const isStr = (v) => typeof v === 'string' && v.trim() !== '';

function normalize(e) {
  if (!e || typeof e !== 'object') return null;
  const provider = isStr(e.provider) ? e.provider.trim().toLowerCase() : '';
  const kind = isStr(e.kind) ? e.kind.trim().toLowerCase() : '';
  if (!PROVIDERS.has(provider) || !KINDS.has(kind)) return null;
  if (!isStr(e.tenant) || !isStr(e.account) || !isStr(e.eventId) || !isStr(e.threadId)) return null;
  if (typeof e.text !== 'string') return null;
  if (typeof e.at !== 'number' && typeof e.at !== 'string') return null;
  if ((provider === 'email') !== (kind === 'email')) return null;
  const t = typeof e.at === 'number' ? e.at : Date.parse(e.at);
  if (!Number.isFinite(new Date(t).getTime())) return null;
  return {
    tenant: e.tenant.trim(),
    provider,
    account: e.account.trim(),
    eventId: e.eventId.trim(),
    threadId: e.threadId.trim(),
    kind,
    text: e.text.trim(),
    at: new Date(t).toISOString(),
  };
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

exports.mergeEvents = function mergeEvents(tenant, events) {
  if (!isStr(tenant)) throw new TypeError('tenant required');
  if (!Array.isArray(events)) throw new TypeError('events must be an array');
  const want = tenant.trim();
  const seen = new Map();
  for (const raw of events) {
    const e = normalize(raw);
    if (!e || e.tenant !== want) continue; // tenant isolation
    const key = JSON.stringify([e.tenant, e.provider, e.account, e.eventId]);
    const prev = seen.get(key);
    // keep earliest copy deterministically on duplicates
    if (!prev || cmp(e.at, prev.at) < 0 || (e.at === prev.at && cmp(JSON.stringify(e), JSON.stringify(prev)) < 0)) {
      seen.set(key, e);
    }
  }
  return [...seen.values()].sort(
    (a, b) =>
      cmp(a.at, b.at) ||
      cmp(a.provider, b.provider) ||
      cmp(a.account, b.account) ||
      cmp(a.threadId, b.threadId) ||
      cmp(a.eventId, b.eventId)
  );
};
