import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { SERVICE_LOGOS, serviceIconHtml, serviceIconUrl } from './serviceLogo';
import { demoSchemas } from './demoServices';
import { WIDGET_REGISTRY } from '../widgets/registry';

const dir = 'web/public/images/services/';

describe('the logos of the services', () => {
    test('are there for every service and every widget that shows one, so none is asked for elsewhere', () => {
        const wanted = new Set([...demoSchemas().map(s => s.icon), ...WIDGET_REGISTRY.flatMap(w => w.logo ?? [])]);
        expect([...wanted].sort()).toEqual(Object.keys(SERVICE_LOGOS).sort());
    });
    test('are the files that ship, and no other', () => {
        const wanted = Object.entries(SERVICE_LOGOS).flatMap(([name, l]) => [`${name}.webp`, ...(l.light ? [`${name}-light.webp`] : [])]);
        expect(readdirSync(dir).sort()).toEqual(wanted.sort());
        for (const f of wanted) {
            expect(readFileSync(dir + f).subarray(8, 12).toString()).toBe('WEBP');
            expect(statSync(dir + f).size).toBeLessThan(20_000);
        }
    });
    test('are served from here, by the name a widget has stored since before', () => {
        expect(serviceIconUrl('jellyfin')).toBe('/images/services/jellyfin.webp');
        expect(serviceIconUrl('immich')).toBe('/images/services/immich.webp');
        expect(serviceIconUrl('pi-hole')).toBe('/images/services/pi-hole.webp');
        expect(serviceIconHtml('jellyfin', 'x')).toBe('<img class="x" src="/images/services/jellyfin.webp" alt="" draggable="false">');
    });
    test('have a light one for a dark board when they are partly black', () => {
        const html = serviceIconHtml('proxmox-backup-server');
        expect(html).toContain('proxmox-backup-server.webp" style="display: var(--logo-by-day)"');
        expect(html).toContain('proxmox-backup-server-light.webp" style="display: var(--logo-by-night)"');
    });
    test('leave any other icon as it is stored', () => {
        expect(serviceIconUrl('/api/icons/abc')).toBe('/api/icons/abc');
        expect(serviceIconUrl('toString')).toContain('/toString.webp');
        expect(serviceIconHtml('/a"><b>')).not.toContain('"><b>');
    });
});

test('each theme shows one of the two', () => {
    const css = readFileSync('web/styles/theme.css', 'utf8');
    const [day, night] = css.split('\n.dark-mode {');
    expect(day).toContain('--logo-by-day: inline;');
    expect(day).toContain('--logo-by-night: none;');
    expect(night).toContain('--logo-by-day: none;');
    expect(night).toContain('--logo-by-night: inline;');
});
