import { describe, expect, test } from 'bun:test';
import { catalogue, CATEGORIES, grouped, hasMenu, search } from './catalogue';
import type { WidgetDefinition } from './registry';
import type { Schema } from './service/serviceTypes';

const widget = (id: string, category: WidgetDefinition['category'], name = id, description = ''): WidgetDefinition =>
    ({ id, category, name, description, icon: '', defaultW: 1, defaultH: 1, componentTag: '' });
const service = (id: string, name: string, category: string, about = ''): Schema =>
    ({ id, name, category, about, icon: id, url_hint: '', fields: null, options: null, actions: null, refresh: null, refresh_default: 60 });

const WORDS: Record<string, string> = { 'widget.telemetry.network': 'Red', 'widget.add.media': 'Multimedia', 'monitor.services': 'Servicios' };
const t = (key: string) => WORDS[key] ?? key;

const widgets = [widget('api', 'other', 'API', 'Cifras de cualquier servicio que responda en JSON'), widget('proxmox', 'infra', 'Proxmox'), widget('service', 'other', 'Servicio'), widget('clock', 'basic', 'Reloj', 'La hora y la fecha')];
const services = [service('adguard', 'AdGuard Home', 'net', 'Consultas y bloqueos'), service('jellyfin', 'Jellyfin', 'media', 'Lo último añadido'), service('pbs', 'Proxmox Backup Server', 'infra'), service('sonarr', 'Sonarr', 'media', 'Próximos episodios')];
const all = catalogue(widgets, services, t);
const ids = (list: { id: string }[]) => list.map(x => x.id);

describe('what there is to add', () => {
    test('has each service as a card of its own, and no card for the widget that draws them', () => {
        expect(ids(all)).toEqual(['clock', 'proxmox', 'service:pbs', 'service:adguard', 'service:jellyfin', 'service:sonarr', 'api']);
        expect(all.find(x => x.id === 'service:pbs')?.widget.id).toBe('service');
    });
    test('has no services for who may not add their widget', () => {
        expect(ids(catalogue(widgets.filter(w => w.id !== 'service'), services, t))).toEqual(['clock', 'proxmox', 'api']);
    });
    test('has the widgets when no service is known', () => {
        expect(ids(catalogue(widgets, [], t))).toEqual(['clock', 'proxmox', 'api']);
    });
    test('puts a service of a category this page does not know in the last group', () => {
        expect(catalogue(widgets, [service('x', 'X', 'toString'), service('y', 'Y', 'new')], t).filter(x => x.service).map(x => x.category)).toEqual(['other', 'other']);
    });
});

describe('the groups', () => {
    test('are the board\'s own, the infrastructure and the services while there are few', () => {
        expect(grouped(all, false).map(g => [g.category, ids(g.entries).length])).toEqual([['basic', 1], ['infra', 2], ['services', 4]]);
    });
    test('are the categories that have something, once there is a menu', () => {
        expect(grouped(all, true).map(g => g.category)).toEqual(['basic', 'infra', 'net', 'media', 'other']);
    });
    test('get a menu from twenty-five on', () => {
        const some = (n: number) => Array.from({ length: n }, () => all[0]!);
        expect(hasMenu(some(24))).toBe(false);
        expect(hasMenu(some(25))).toBe(true);
    });
});

describe('a search', () => {
    test('finds by any part of a name, the ones that start with it first', () => {
        expect(ids(search(all, 'pro', t))).toEqual(['proxmox', 'service:pbs', 'service:sonarr']);
        expect(ids(search(all, 'fin', t))).toEqual(['service:jellyfin']);
        const homes = catalogue(widgets, [services[0]!, service('ha', 'Home Assistant', 'home')], t);
        expect(ids(search(homes, 'home', t))).toEqual(['service:ha', 'service:adguard']);
    });
    test('takes no notice of capitals and accents', () => {
        expect(ids(search(all, '  PROXIMOS ', t))).toEqual(['service:sonarr']);
        expect(ids(search(all, 'último', t))).toEqual(['service:jellyfin']);
    });
    test('finds by the start of a word of what it shows or of its category, not by its middle', () => {
        expect(ids(search(all, 'son', t))).toEqual(['service:sonarr']);
        expect(ids(search(all, 'red', t))).toEqual(['service:adguard']);
        expect(ids(search(all, 'la hora', t))).toEqual(['clock']);
    });
    test('finds inside what is written without spaces', () => {
        const ja = catalogue([widget('clock', 'basic', '時計', '都市の時刻と日付')], [], t);
        expect(ids(search(ja, '日付', t))).toEqual(['clock']);
    });
    test('finds nothing for what is not there, and everything for nothing', () => {
        expect(search(all, 'plex', t)).toEqual([]);
        expect(search(all, '  ', t)).toBe(all);
    });
});

test('every category has a name', () => {
    expect(Object.values(CATEGORIES).every(Boolean)).toBe(true);
});
