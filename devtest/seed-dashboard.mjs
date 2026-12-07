// Adds sample drafts of every type to the devtest queue so the dashboard can be reviewed without running the agent.
// Usage: SA_HOME=devtest/.state SA_DEVTEST=1 node devtest/seed-dashboard.mjs
import * as store from '../lib/store.mjs';

if (process.env.SA_DEVTEST !== '1') { console.error('refusing: set SA_DEVTEST=1 and SA_HOME=devtest/.state'); process.exit(1); }
const inDays = (d, h, m = 0) => { const t = new Date(); t.setDate(t.getDate() + d); t.setHours(h, m, 0, 0); return t.toISOString(); };
const add = (x) => store.addItem(x).item;

add({ type: 'post', platform: 'linkedin', title: 'How we cut dashboard load time from 4.1s to 1.6s',
  scheduledFor: inDays(2, 9, 30), dedupeKey: 'seed:post:li-perf',
  rationale: 'Your best-performing LinkedIn posts are concrete performance write-ups. Tuesday 09:30 is when your network is most active.',
  payload: { text: `Our merchant dashboard took 4.1s to load. Now it takes 1.6s.\n\nThree changes did most of the work:\n1. Moved data fetching to the server with Next.js, so the browser stops waterfalling requests\n2. Split the heaviest charts into lazy-loaded chunks\n3. Cached the slowest API responses in Redis\n\nNo rewrite and no new framework, just measuring first.\n\nWhat's the biggest win you've had from one boring change?\n\n#React #NextJS #WebPerformance`, hashtags: ['React', 'NextJS', 'WebPerformance'] } });
add({ type: 'post', platform: 'twitter', title: 'Redis caching tip (thread starter)',
  scheduledFor: inDays(1, 13, 0), dedupeKey: 'seed:post:x-redis',
  rationale: 'Short practical tips get the most replies on X. Weekday lunchtime slot.',
  payload: { text: 'Cut our API p95 latency by 45% with one rule: cache the response, not the query.\n\nKey = route + params + user role. TTL = how stale the product can tolerate.\n\nMeasure before and after, every time.' } });
add({ type: 'profile_update', platform: 'linkedin', title: 'LinkedIn headline', dedupeKey: 'seed:profile:li-headline',
  rationale: 'The current headline has no stack keywords, and recruiters search by stack. The proposal uses only skills from your master CV.',
  payload: { section: 'Headline', current: 'Software Engineer at ShopLoop', proposed: 'Senior Software Engineer @ ShopLoop · React, Next.js, Node.js, PostgreSQL · Building fast dashboards and APIs',
    howTo: 'Profile → Edit intro (pencil) → Headline → paste → Save' } });
add({ type: 'engagement', platform: 'linkedin', title: 'Reply to recruiter (Nadia, TechBridge)', dedupeKey: 'seed:eng:recruiter',
  rationale: 'A recruiter messaged about a Senior Frontend role that matches your targets. A quick reply keeps the conversation going.',
  payload: { action: 'reply', targetUrl: 'https://www.linkedin.com/messaging/', context: 'Nadia: "Hi Rafi, we have a Senior Frontend role (React/Next.js, hybrid Dhaka). Open to a chat?"',
    text: 'Hi Nadia, thanks for reaching out. Yes, I am open to a chat. React/Next.js and hybrid in Dhaka both suit me well. Could you share the job description and the salary range? I am free most evenings this week.' } });
add({ type: 'job_application', platform: 'devtest', title: 'Full Stack Engineer — Lumen Pay (Remote)', dedupeKey: 'seed:job:lumen',
  rationale: 'Good fit on React + Node.js + PostgreSQL. Gap: the posting asks for GraphQL, which is not in your profile, so it is not claimed.',
  payload: { jobUrl: 'http://127.0.0.1:4399/jobs/j9', company: 'Lumen Pay', role: 'Full Stack Engineer', location: 'Remote', matchScore: 71, applyMethod: 'platform_form',
    cvPdfPath: 'output/cvs/pixelharbor-senior-react-developer.pdf',
    coverLetter: 'Dear Lumen Pay team,\n\nI build React front ends and the Node.js/PostgreSQL APIs behind them. At ShopLoop I designed an order API handling 30k orders a day...\n\nBest regards,\nRafi Ahmed',
    answers: { 'Full name': 'Rafi Ahmed', 'Expected salary (BDT/month)': '200000', 'Years of GraphQL experience': 'NEEDS USER INPUT' } } });
const failed = add({ type: 'post', platform: 'facebook', title: 'Open-source QueueBoard update', dedupeKey: 'seed:post:fb-queueboard',
  rationale: 'Facebook friends respond well to project milestones.', payload: { text: 'QueueBoard just crossed 400 stars on GitHub! Thanks to everyone who tried it.' } });
store.updateItem(failed.id, { status: 'approved' }, 'user', 'approve');
store.updateItem(failed.id, { status: 'failed', result: 'Facebook showed a security checkpoint ("Confirm it\'s you") before the composer opened. Complete it in the Chrome window, then reopen this item.' }, 'agent');
for (const [kind, extra] of [['login', { platform: 'linkedin', status: 'logged_in' }], ['login', { platform: 'facebook', status: 'needs_human' }]])
  store.logActivity({ kind, ...extra });
console.log('seeded', store.listItems().length, 'items');
