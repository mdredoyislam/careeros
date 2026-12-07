// The only boundary that touches a browser. Tests bind BROWSER_DRIVER to a fake; PlaywrightDriver is the real one.
import type { FiverrProfilePayload, GigPayload, LoginHelpers, ProposalPayload, Site, SubmitResult, UpworkJob, UpworkProfilePayload } from './sites/common';

export const BROWSER_DRIVER = Symbol('BROWSER_DRIVER');

/** Sealed-at-rest JSON from Playwright's storageState(): cookies + localStorage. Only ever held in memory in plaintext. */
export type StorageState = string;

export interface DriverRun<T> { value: T; storageState: StorageState }

export interface InteractiveOptions {
  /** Saved state to start from (null = a fresh window). */
  storageState: StorageState | null;
  timeoutMs: number;
  /** login: finish as soon as the site shows a signed-in page. fix: stay open until the user closes the window. */
  mode: 'login' | 'fix';
  startUrl?: string;
}

export type ProfileUpdate = { site: 'UPWORK'; payload: UpworkProfilePayload } | { site: 'FIVERR'; payload: FiverrProfilePayload };

export interface BrowserDriver {
  /**
   * Opens a visible window the user drives by hand. Resolves with the exported state once signed in (login) or when the
   * window is closed while signed in (fix). Throws NeedsUserError on timeout or if the user closes it signed out.
   */
  interactive(site: Site, o: InteractiveOptions): Promise<StorageState>;
  searchUpwork(state: StorageState | null, query: string, h: LoginHelpers): Promise<DriverRun<UpworkJob[]>>;
  submitProposal(state: StorageState | null, p: ProposalPayload, h: LoginHelpers): Promise<DriverRun<SubmitResult>>;
  updateGig(state: StorageState | null, p: GigPayload, h: LoginHelpers): Promise<DriverRun<SubmitResult>>;
  updateProfile(state: StorageState | null, u: ProfileUpdate, h: LoginHelpers): Promise<DriverRun<SubmitResult>>;
}
