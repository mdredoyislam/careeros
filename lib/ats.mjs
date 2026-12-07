// ATS (applicant tracking system) readiness check for a Markdown CV.
// Heuristics only: it checks what ATS parsers and recruiters reliably trip over, it is not a real ATS.

// "Extra facts for applications" holds salary/notice-period answers for screening questions; it is never printed.
export function dropPrivate(md) {
  const out = []; let skip = false;
  for (const line of String(md).split('\n')) {
    if (/^#{1,2}\s/.test(line)) skip = /^##\s+extra facts/i.test(line);
    if (!skip) out.push(line);
  }
  return out.join('\n').replace(/<!--[\s\S]*?-->/g, '').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

const SECTIONS = {
  Summary: /^(summary|professional summary|profile|about( me)?|objective)$/i,
  Skills: /^(skills|technical skills|core skills|skills & tools|tech stack)$/i,
  Experience: /^(experience|work experience|professional experience|employment( history)?)$/i,
  Education: /^(education|academic background)$/i,
};
const WEAK = /^(responsible for|worked on|helped|assisted|involved in|participated in|tasked with|duties included|in charge of)\b/i;
const PLACEHOLDER = /(Your Name|you@example\.com|example\.com|XXXX|Mon YYYY|\(YYYY\)|Job Title — Company|Project Name — link|<key tech>|Degree — Institution)/;

// Tech/role keywords recognised in job descriptions. [label, pattern]
const KW = [
  ['JavaScript', 'javascript|(?<![.\\w])js\\b'], ['TypeScript', 'typescript|\\bts\\b'], ['Python', 'python'], ['Java', '\\bjava\\b(?!\\s*script)'],
  ['Go', 'golang|\\bgo\\b(?= developer| engineer|lang|,|/)'], ['Rust', '\\brust\\b'], ['C#', 'c#|\\.net\\b|dotnet'], ['C++', 'c\\+\\+'], ['PHP', '\\bphp\\b'],
  ['Ruby', '\\bruby\\b'], ['Kotlin', 'kotlin'], ['Swift', '\\bswift\\b'], ['Dart', '\\bdart\\b'], ['SQL', '\\bsql\\b'],
  ['React', '\\breact(\\.js|js)?\\b(?! native)'], ['React Native', 'react native'], ['Next.js', 'next\\.?js'], ['Vue', '\\bvue(\\.js|js)?\\b'], ['Nuxt', 'nuxt'],
  ['Angular', 'angular'], ['Svelte', 'svelte'], ['Redux', 'redux'], ['Tailwind', 'tailwind'], ['HTML', '\\bhtml5?\\b'], ['CSS', '\\bcss3?\\b|sass|scss'],
  ['Flutter', 'flutter'], ['Node.js', 'node(\\.js|js)?\\b'], ['Express', '\\bexpress(\\.js|js)?\\b'], ['NestJS', 'nest\\.?js'], ['Django', 'django'],
  ['FastAPI', 'fastapi'], ['Flask', '\\bflask\\b'], ['Spring', '\\bspring( boot)?\\b'], ['Laravel', 'laravel'], ['Rails', '\\brails\\b'],
  ['GraphQL', 'graphql'], ['REST APIs', '\\brest(ful)?\\b'], ['gRPC', 'grpc'], ['WebSockets', 'websockets?|socket\\.io'], ['Microservices', 'micro-?services?'],
  ['PostgreSQL', 'postgres(ql)?'], ['MySQL', 'mysql'], ['MongoDB', 'mongo(db)?'], ['Redis', '\\bredis\\b'], ['Elasticsearch', 'elastic ?search'],
  ['DynamoDB', 'dynamodb'], ['Kafka', 'kafka'], ['RabbitMQ', 'rabbitmq'], ['Prisma', 'prisma'],
  ['AWS', '\\baws\\b|amazon web services'], ['GCP', '\\bgcp\\b|google cloud'], ['Azure', '\\bazure\\b'], ['Docker', 'docker'], ['Kubernetes', 'kubernetes|\\bk8s\\b'],
  ['Terraform', 'terraform'], ['CI/CD', 'ci ?/ ?cd|continuous (integration|delivery|deployment)'], ['GitHub Actions', 'github actions'], ['Jenkins', 'jenkins'],
  ['Linux', '\\blinux\\b'], ['Nginx', 'nginx'], ['Serverless', 'serverless|\\blambda\\b'], ['Git', '\\bgit\\b'],
  ['Unit testing', 'unit test|jest|vitest|mocha|pytest|junit'], ['E2E testing', 'cypress|playwright|e2e|end-to-end test'], ['TDD', '\\btdd\\b|test-driven'],
  ['Agile', 'agile|scrum|kanban'], ['System design', 'system design|architecture'], ['Performance', 'performance optimi[sz]ation|web vitals'],
  ['Security', 'owasp|application security|secure coding'], ['Machine learning', 'machine learning|\\bml\\b'], ['LLM / AI', '\\bllms?\\b|generative ai|openai|langchain'],
  ['Data structures', 'data structures|algorithms'], ['Mentoring', 'mentor'], ['Leadership', 'team lead|tech lead|leadership'], ['Communication', 'communication skills'],
];
const kwRe = KW.map(([label, p]) => [label, new RegExp(p, 'i')]);

export function keywordMatch(cvText, jobText) {
  if (!jobText || !jobText.trim()) return null;
  const wanted = kwRe.filter(([, re]) => re.test(jobText));
  const matched = wanted.filter(([, re]) => re.test(cvText)).map(([l]) => l);
  const missing = wanted.filter(([, re]) => !re.test(cvText)).map(([l]) => l);
  return { matched, missing, pct: wanted.length ? Math.round((matched.length / wanted.length) * 100) : null };
}

export function atsCheck(markdown, jobText = '') {
  const md = dropPrivate(markdown);
  const lines = md.split('\n');
  const text = md.replace(/[#*_`>]/g, '');
  const words = text.split(/\s+/).filter(Boolean).length;

  // Walk the document to group bullets/headings by H2 section.
  const sec = {}; let cur = '';
  for (const l of lines) {
    const h2 = l.match(/^##\s+(.+)/);
    if (h2) { cur = h2[1].trim(); sec[cur] = { h3: [], bullets: [] }; continue; }
    if (!cur) continue;
    if (/^###\s+/.test(l)) sec[cur].h3.push(l.replace(/^###\s+/, ''));
    else if (/^\s*[-*]\s+\S/.test(l)) sec[cur].bullets.push(l.replace(/^\s*[-*]\s+/, '').replace(/\*\*/g, ''));
  }
  const find = (re) => Object.keys(sec).find((k) => re.test(k));
  const expKey = find(SECTIONS.Experience);
  const exp = expKey ? sec[expKey] : { h3: [], bullets: [] };
  const workBullets = [...exp.bullets, ...(sec[find(/^projects?$/i)]?.bullets || [])].filter((b) => !/^stack:/i.test(b));

  const checks = [];
  const add = (label, state, detail, weight) => checks.push({ label, state, detail, weight });

  const h1 = (lines.find((l) => /^#\s/.test(l)) || '').replace(/^#\s+/, '');
  add('Name at the top', h1 && !PLACEHOLDER.test(h1) ? 'ok' : 'fail', h1 ? h1 : 'Start with "# Full Name"', 5);
  const email = text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
  add('Email address', email && !/example\.com/.test(email[0]) ? 'ok' : 'fail', email ? email[0] : 'Add an email in the line under your name', 10);
  add('Phone number', /\+?\d[\d\s().-]{8,}\d/.test(text) && !/X{3,}/.test(text) ? 'ok' : 'warn', 'Recruiters in BD usually expect a phone number', 5);
  add('LinkedIn / GitHub link', /linkedin\.com|github\.com|gitlab\.com/i.test(text) ? 'ok' : 'warn', 'Add linkedin.com/in/… and github.com/…', 5);

  const missingSec = Object.keys(SECTIONS).filter((s) => !find(SECTIONS[s]));
  add('Standard section headings', missingSec.length === 0 ? 'ok' : missingSec.length <= 1 ? 'warn' : 'fail',
    missingSec.length ? `Missing: ${missingSec.join(', ')}. ATS parsers look for these exact names.` : 'Summary, Skills, Experience, Education found', 15);

  const dated = exp.h3.filter((h) => /(19|20)\d{2}/.test(h) && !/YYYY/.test(h)).length;
  add('Dates on every job', exp.h3.length && dated === exp.h3.length ? 'ok' : dated ? 'warn' : 'fail',
    exp.h3.length ? `${dated} of ${exp.h3.length} jobs have dates, e.g. "(Jan 2023 – Present)"` : 'Add jobs as "### Title — Company, City (Mon YYYY – Mon YYYY)"', 10);

  const quant = workBullets.filter((b) => /\d/.test(b)).length;
  const qr = workBullets.length ? quant / workBullets.length : 0;
  add('Quantified achievements', qr >= 0.4 ? 'ok' : qr >= 0.2 ? 'warn' : 'fail',
    `${quant} of ${workBullets.length} bullets contain a number (aim for 40%+: %, users, ms, ৳, team size)`, 15);

  const weak = workBullets.filter((b) => WEAK.test(b));
  add('Strong action verbs', weak.length === 0 ? 'ok' : weak.length <= 2 ? 'warn' : 'fail',
    weak.length ? `Start with a verb like Built, Led, Cut, Shipped instead of: "${weak[0].slice(0, 40)}…"` : 'Bullets start with action verbs', 10);

  add('Length (1–2 pages)', words >= 300 && words <= 1000 ? 'ok' : words >= 180 && words <= 1300 ? 'warn' : 'fail',
    `${words} words${words < 300 ? ' — add more detail' : words > 1000 ? ' — trim older or less relevant items' : ''}`, 10);

  const long = workBullets.filter((b) => b.split(/\s+/).length > 35);
  add('Concise bullets', long.length === 0 ? 'ok' : 'warn', long.length ? `${long.length} bullet(s) over 35 words` : 'All bullets under 35 words', 5);

  const ph = lines.filter((l) => PLACEHOLDER.test(l) || /^\s*-\s*$/.test(l) || /^\s*-\s*\*\*[^*]+:\*\*\s*$/.test(l));
  add('No leftover placeholders', ph.length === 0 ? 'ok' : 'fail', ph.length ? `${ph.length} line(s), e.g. "${ph[0].trim().slice(0, 50)}"` : 'Clean', 10);

  const unsafe = [/^\s*\|.*\|\s*$/m.test(md) && 'tables', /!\[/.test(md) && 'images', /<(table|img|div|span)\b/i.test(md) && 'HTML layout',
    /[\u{1F300}-\u{1FAFF}☀-➿]/u.test(md) && 'emoji/icons'].filter(Boolean);
  add('ATS-safe formatting', unsafe.length ? 'fail' : 'ok', unsafe.length ? `Remove ${unsafe.join(', ')} — parsers drop or scramble them` : 'Single column, plain text, no tables or images', 5);

  const kw = keywordMatch(text, jobText);
  if (kw && kw.pct != null) {
    add('Job keyword match', kw.pct >= 70 ? 'ok' : kw.pct >= 45 ? 'warn' : 'fail', `${kw.matched.length} of ${kw.matched.length + kw.missing.length} keywords from the job post`, 20);
  }

  const total = checks.reduce((s, c) => s + c.weight, 0);
  const got = checks.reduce((s, c) => s + (c.state === 'ok' ? c.weight : c.state === 'warn' ? c.weight / 2 : 0), 0);
  return { score: Math.round((got / total) * 100), words, checks, keywords: kw };
}
