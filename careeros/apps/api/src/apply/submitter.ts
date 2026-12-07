// What the apply worker asks of a browser. Bound to PlaywrightSubmitter in the app; tests bind a fake.
import type { CvContent } from '../jobs/match';

export const APPLY_SUBMITTER = Symbol('APPLY_SUBMITTER');

export interface SubmitInput {
  applicationId: string;
  jobUrl: string | null;
  jobTitle: string;
  company: string;
  cv: CvContent;
  coverLetter: string;
}

/**
 * DONE: the site confirmed the application. NEEDS_USER: the agent stopped (unsupported site, CAPTCHA, a question the CV
 * can't answer, or it can't tell whether the click went through); the person applies by hand or retries. FAILED: it broke
 * before anything was submitted. Neither of the last two is ever retried automatically.
 */
export type SubmitOutcome =
  | { status: 'DONE'; message: string; proof: string }
  | { status: 'NEEDS_USER'; message: string }
  | { status: 'FAILED'; message: string };

export interface ApplySubmitter {
  submit(input: SubmitInput): Promise<SubmitOutcome>;
  /** The CV as an ATS-friendly PDF (used for email applications). */
  resumePdf(cv: CvContent): Promise<Buffer>;
}
