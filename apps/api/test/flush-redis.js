// Empties the e2e Redis db (from REDIS_URL) so queued or repeatable jobs from an earlier, interrupted run can't leak in.
const IORedis = require('ioredis');
const url = process.env.REDIS_URL || '';
if (!/\/[1-9]\d*$/.test(url)) { console.error('refusing to flush: REDIS_URL must point at a non-zero test db'); process.exit(1); }
const r = new IORedis(url, { maxRetriesPerRequest: 1 });
r.flushdb().then(() => r.quit()).catch((e) => { console.error(e.message); process.exit(1); });
