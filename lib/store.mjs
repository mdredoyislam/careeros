// File-based approval queue. One JSON file per item in data/queue/.
// Lifecycle: pending -> approved | rejected ; approved -> done | failed
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { P, DEVTEST } from './paths.mjs';

export const TYPES = ['job_application', 'post', 'profile_update', 'engagement'];
export const PLATFORMS = ['facebook', 'twitter', 'linkedin', 'bdjobs', 'glassdoor', ...(DEVTEST ? ['devtest'] : [])];
export const STATUSES = ['pending', 'approved', 'rejected', 'done', 'failed'];
// Daily limits for actions executed after approval (keeps accounts safe from spam flags).
export const LIMITS = { job_application: 15, post: 3, engagement: 25, profile_update: 10 };

const file = (id) => path.join(P.queue, `${id}.json`);
const now = () => new Date().toISOString();

function safeId(id) {
  if (!/^[a-z0-9_-]+$/i.test(id)) throw new Error(`invalid id: ${id}`);
  return id;
}

export function addItem({ type, platform, title, payload, rationale, scheduledFor, dedupeKey }) {
  if (!TYPES.includes(type)) throw new Error(`type must be one of ${TYPES}`);
  if (!PLATFORMS.includes(platform)) throw new Error(`platform must be one of ${PLATFORMS}`);
  if (dedupeKey) {
    const dup = listItems().find((i) => i.dedupeKey === dedupeKey && i.status !== 'rejected');
    if (dup) return { duplicate: true, item: dup };
  }
  const id = `${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${type}-${crypto.randomBytes(3).toString('hex')}`;
  const item = {
    id, type, platform, title, payload: payload || {}, rationale: rationale || '',
    scheduledFor: scheduledFor || null, dedupeKey: dedupeKey || null,
    status: 'pending', createdAt: now(), updatedAt: now(), history: [{ at: now(), status: 'pending', by: 'agent' }],
  };
  fs.writeFileSync(file(id), JSON.stringify(item, null, 2));
  return { duplicate: false, item };
}

export function getItem(id) {
  const f = file(safeId(id));
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
}

export function listItems({ status, type, platform } = {}) {
  return fs.readdirSync(P.queue).filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(P.queue, f), 'utf8')))
    .filter((i) => (!status || i.status === status) && (!type || i.type === type) && (!platform || i.platform === platform))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function updateItem(id, patch, by = 'agent', note) {
  const item = getItem(id);
  if (!item) throw new Error(`no such item: ${id}`);
  if (patch.status && !STATUSES.includes(patch.status)) throw new Error('bad status');
  Object.assign(item, patch, { updatedAt: now() });
  if (patch.status || note) item.history.push({ at: now(), status: item.status, by, note });
  fs.writeFileSync(file(id), JSON.stringify(item, null, 2));
  return item;
}

export function logActivity(entry) {
  fs.appendFileSync(P.activity, JSON.stringify({ at: now(), ...entry }) + '\n');
}

export function readActivity(limit = 100) {
  if (!fs.existsSync(P.activity)) return [];
  return fs.readFileSync(P.activity, 'utf8').trim().split('\n').filter(Boolean).slice(-limit).map((l) => JSON.parse(l));
}

// Count actions of a kind done today (for rate limits).
export function doneToday(type, platform) {
  const day = now().slice(0, 10);
  return listItems({ type }).filter((i) => i.status === 'done' && (!platform || i.platform === platform) && i.updatedAt.startsWith(day)).length;
}
