import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });

// SA_HOME relocates all state (used by the devtest so it never touches real data).
const HOME = process.env.SA_HOME ? path.resolve(process.env.SA_HOME) : ROOT;
export const DEVTEST = process.env.SA_DEVTEST === '1';

export const P = {
  home: HOME,
  data: path.join(HOME, 'data'),
  queue: path.join(HOME, 'data', 'queue'),
  activity: path.join(HOME, 'data', 'activity.jsonl'),
  insights: path.join(HOME, 'data', 'insights.md'),
  cvs: path.join(HOME, 'output', 'cvs'),
  profile: path.join(HOME, 'profile'),
  masterCv: path.join(HOME, 'profile', 'master-cv.md'),
  preferences: path.join(HOME, 'profile', 'preferences.md'),
  chromeProfile: path.join(HOME, '.chrome-profile'),
  logs: path.join(HOME, 'logs'),
};
for (const d of [P.queue, P.cvs, P.logs]) fs.mkdirSync(d, { recursive: true });

export const CDP_PORT = Number(process.env.CDP_PORT || 9222);
export const CDP_URL = `http://127.0.0.1:${CDP_PORT}`;
