// ATS readiness heuristics for a structured CV. Checks what parsers and recruiters reliably trip over; it is not a real ATS.
import { cvText, type CvContent } from './cv.schema';

export interface AtsCheck { id: string; label: string; pass: boolean; weight: number; hint: string }
export interface AtsResult { score: number; checks: AtsCheck[]; keywords: { found: string[]; missing: string[] }; words: number }

export const WEAK_START = /^(responsible for|worked on|helped|assisted|involved in|participated in|tasked with|duties included|in charge of)\b/i;
const PLACEHOLDER = /(your name|you@example\.com|example\.com|xxxx|lorem ipsum|mon yyyy|\byyyy\b|job title|company name|project name|<[^>]+>|\[[^\]]+\]|\btbd\b)/i;
const ACTION_VERB = /^(achieved|architected|automated|built|championed|coached|created|cut|delivered|designed|developed|drove|enabled|engineered|established|grew|implemented|improved|increased|introduced|launched|led|managed|mentored|migrated|optimi[sz]ed|owned|planned|reduced|refactored|rebuilt|redesigned|scaled|shipped|simplified|spearheaded|streamlined|taught|tested|wrote|added|analy[sz]ed|boosted|consolidated|coordinated|defined|deployed|doubled|halved|integrated|maintained|modernized|negotiated|organized|ran|resolved|saved|secured|set up|standardi[sz]ed|supported|trained|transformed|tripled|won)\b/i;

// Tech/role keywords recognised in job descriptions: [label, pattern].
const KW: [string, string][] = [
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
  ['Unit testing', 'unit test|jest|vitest|mocha|pytest|junit'], ['E2E testing', 'cypress|playwright|\\be2e\\b|end-to-end test'], ['TDD', '\\btdd\\b|test-driven'],
  ['Agile', 'agile|scrum|kanban'], ['System design', 'system design|architecture'], ['Performance', 'performance optimi[sz]ation|web vitals'],
  ['Security', 'owasp|application security|secure coding'], ['Machine learning', 'machine learning|\\bml\\b'], ['LLM / AI', '\\bllms?\\b|generative ai|openai|langchain'],
  ['Data structures', 'data structures|algorithms'], ['Mentoring', 'mentor'], ['Leadership', 'team lead|tech lead|leadership'], ['Communication', 'communication skills'],
  ['Figma', 'figma'], ['Excel', '\\bexcel\\b'], ['Power BI', 'power ?bi'], ['Tableau', 'tableau'], ['SEO', '\\bseo\\b'], ['Salesforce', 'salesforce'],
];
const KW_RE = KW.map(([label, p]) => [label, new RegExp(p, 'i')] as const);

/** Job-description keywords, split by whether the CV already mentions them. */
export function keywordMatch(cv: string, job?: string | null): { found: string[]; missing: string[] } {
  if (!job?.trim()) return { found: [], missing: [] };
  const wanted = KW_RE.filter(([, re]) => re.test(job));
  return {
    found: wanted.filter(([, re]) => re.test(cv)).map(([l]) => l),
    missing: wanted.filter(([, re]) => !re.test(cv)).map(([l]) => l),
  };
}

/** True if `text` matches the job keyword `label` (used by the rules tailor). */
export function mentionsKeyword(text: string, label: string): boolean {
  const re = KW_RE.find(([l]) => l === label)?.[1];
  return re ? re.test(text) : text.toLowerCase().includes(label.toLowerCase());
}

export function atsScore(c: CvContent, jobDescription?: string | null): AtsResult {
  const text = cvText(c);
  const words = text.split(/\s+/).filter(Boolean).length;
  const bullets = [...c.experience.flatMap((e) => e.bullets), ...c.projects.flatMap((p) => p.bullets)].map((b) => b.trim()).filter(Boolean);
  const checks: AtsCheck[] = [];
  const add = (id: string, label: string, pass: boolean, weight: number, hint: string) => checks.push({ id, label, pass, weight, hint });

  const missing = [
    !c.summary.trim() && 'Summary', !c.skills.length && 'Skills',
    !c.experience.length && 'Experience', !c.education.length && 'Education',
  ].filter(Boolean);
  add('sections', 'Standard sections', missing.length === 0, 15,
    missing.length ? `Add ${missing.join(', ')}. ATS parsers look for these headings.` : 'Summary, Skills, Experience and Education are present');

  const b = c.basics;
  const gaps = [
    !b.name.trim() && 'name', !/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(b.email.trim()) && 'a valid email',
    !/\+?\d[\d\s().-]{6,}\d/.test(b.phone) && 'a phone number', !b.location.trim() && 'a location',
  ].filter(Boolean);
  add('contact', 'Complete contact details', gaps.length === 0, 15, gaps.length ? `Add ${gaps.join(', ')}` : 'Name, email, phone and location are set');
  add('links', 'LinkedIn / GitHub / portfolio link', b.links.some((l) => l.trim()), 5, 'Add a linkedin.com/in/… or portfolio link');

  const undated = c.experience.filter((e) => !/(19|20)\d{2}/.test(e.start) || !(e.end.trim() && (/(19|20)\d{2}/.test(e.end) || /present|current|now/i.test(e.end))));
  add('dates', 'Dates on every job', c.experience.length > 0 && undated.length === 0, 10,
    undated.length ? `${undated.length} job(s) missing a start or end date, e.g. "Jan 2023" to "Present"` : 'Every job is dated');

  const strong = bullets.filter((x) => ACTION_VERB.test(x)).length;
  add('verbs', 'Bullets start with action verbs', bullets.length > 0 && strong / bullets.length >= 0.6, 10,
    `${strong} of ${bullets.length} bullets start with a verb like Built, Led, Cut or Shipped`);

  const quant = bullets.filter((x) => /\d/.test(x)).length;
  add('metrics', 'Quantified achievements', bullets.length > 0 && quant / bullets.length >= 0.4, 15,
    `${quant} of ${bullets.length} bullets contain a number (aim for 40%+: %, users, ms, team size)`);

  const weak = bullets.filter((x) => WEAK_START.test(x));
  add('weak', 'No "responsible for" phrasing', weak.length === 0, 5,
    weak.length ? `Rewrite as an outcome: "${weak[0].slice(0, 50)}"` : 'No passive duty phrasing');

  const long = bullets.filter((x) => x.split(/\s+/).length > 35);
  add('concise', 'Concise bullets', long.length === 0, 5, long.length ? `${long.length} bullet(s) over 35 words` : 'All bullets under 35 words');

  add('length', 'Length (1–2 pages)', words >= 250 && words <= 1000, 10,
    `${words} words${words < 250 ? ': add more detail' : words > 1000 ? ': trim older or less relevant items' : ''}`);

  const ph = text.split('\n').filter((l) => PLACEHOLDER.test(l));
  add('placeholders', 'No leftover placeholders', ph.length === 0, 10, ph.length ? `Replace placeholder text such as "${ph[0].trim().slice(0, 50)}"` : 'Clean');

  const keywords = keywordMatch(text, jobDescription);
  const wanted = keywords.found.length + keywords.missing.length;
  if (wanted) {
    const pct = keywords.found.length / wanted;
    add('keywords', 'Job keyword match', pct >= 0.7, 20,
      `${keywords.found.length} of ${wanted} job keywords found${keywords.missing.length ? `. Missing: ${keywords.missing.slice(0, 6).join(', ')}` : ''}`);
  }

  const total = checks.reduce((s, x) => s + x.weight, 0);
  const got = checks.reduce((s, x) => s + (x.pass ? x.weight : 0), 0);
  return { score: Math.round((got / total) * 100), checks, keywords, words };
}
