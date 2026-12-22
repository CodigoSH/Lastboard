import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { userStore } from '../../../store/userStore';
import { setupButtonHtml } from './setupButton';

// Docker and Proxmox with nothing connected: the way to the settings is for the account that has those settings.

const as = (role: string | null) => spyOn(userStore, 'getUser').mockReturnValue((role ? { role } : null) as any);
let spy: ReturnType<typeof as> | undefined;
// The last test stands nothing in, and it may be the first to run.
afterEach(() => spy?.mockRestore());

const page = (name: string) => Bun.file(new URL(`../${name}/${name}.ts`, import.meta.url)).text();

describe('the button of an empty page', () => {
    test('is there for an administrator, with its hint', () => {
        spy = as('Admin');
        expect(setupButtonHtml('Add <host>', 'Add one')).toBe('Add one<app-button variant="primary" data-open-settings>Add &lt;host&gt;</app-button>');
    });

    test('is not there for any other account, nor before the account is known', () => {
        for (const role of ['user', null]) {
            spy = as(role);
            expect(setupButtonHtml('Add', 'Add one')).toBe('');
            spy.mockRestore();
        }
    });

    test('is what both pages draw, and neither writes its own', async () => {
        for (const name of ['DockerPage', 'ProxmoxPage']) {
            const source = await page(name);
            expect(source.includes('setupButtonHtml(t(')).toBe(true);
            expect(source.includes('<app-button variant="primary" data-open-settings')).toBe(false);
        }
    });
});
