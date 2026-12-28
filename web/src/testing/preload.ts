import { install } from './standIns';

/**
 * Runs once before any test file (bunfig.toml). The user store and what it imports (the API service, the demo
 * service, the translator) read the browser as they load, and Bun loads a module once per run: a test file that
 * reaches them without stand-ins of its own only passed when another file had loaded them first, which
 * `--randomize` does not promise. They are loaded here, with the stand-ins in place, and the stand-ins are taken
 * away again: each test still installs what it needs.
 */
const browser = install();
try {
    await import('../store/userStore');
    const { i18n } = await import('../services/i18n');
    await i18n.ensureInitialized();
} finally {
    browser.restore();
}
