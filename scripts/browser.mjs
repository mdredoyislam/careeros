// Start the dedicated Chrome (CDP on 127.0.0.1) that the agent and login tools share.
import { ensureBrowser } from '../lib/browser.mjs';
import { CDP_URL } from '../lib/paths.mjs';

await ensureBrowser();
console.log(`Chrome ready at ${CDP_URL} (profile: .chrome-profile/)`);
