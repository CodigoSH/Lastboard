import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { install, StandIns } from '../../../testing/standIns';

// What the clock's and the weather's settings save, and the sizes each may take on the board.

class FakeHost {
    shadowRoot: any = null;
    attachShadow() {
        this.shadowRoot = {
            adoptedStyleSheets: [], innerHTML: '',
            addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
        };
        return this.shadowRoot;
    }
}

const NAMES = ['HTMLElement', 'customElements', 'fetch'] as const;
const before = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
let browser: StandIns;
let Modal: new () => any;
let Grid: new () => any;
let asked: string[] = [];
let cities: unknown[] = [];

beforeAll(async () => {
    browser = install();
    const tags = new Map<string, new () => any>();
    Object.defineProperty(globalThis, 'HTMLElement', { value: FakeHost, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'customElements', {
        value: { define: (tag: string, c: new () => any) => { tags.set(tag, c); }, get: (tag: string) => tags.get(tag) },
        configurable: true, writable: true,
    });
    await import(`./WidgetConfigModal.ts?clock-${Math.random()}`);
    await import(`../../dashboard/BookmarkGrid/BookmarkGrid.ts?clock-${Math.random()}`);
    Modal = tags.get('widget-config-modal')!;
    Grid = tags.get('bookmark-grid')!;
    await browser.updateCheckDone();
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        asked.push(String(input));
        return new Response(JSON.stringify({ results: cities }));
    }) as typeof fetch;
});
afterEach(() => { asked = []; cities = []; });
afterAll(() => {
    for (const [name, d] of before) {
        if (d) Object.defineProperty(globalThis, name, d); else delete (globalThis as any)[name];
    }
    browser.restore();
});

/** The window with these fields in its form. */
function form(fields: Record<string, string | boolean>) {
    const modal = new Modal();
    modal.shadowRoot.getElementById = (id: string) => {
        if (!(id in fields)) return null;
        const v = fields[id];
        return typeof v === 'boolean' ? { checked: v } : { value: v };
    };
    return modal;
}

const MADRID = { name: 'Madrid', country: 'Spain', latitude: 40.4165, longitude: -3.7026, timezone: 'Europe/Madrid' };
const BOGOTA = { name: 'Madrid', country: 'Colombia', latitude: 4.7, longitude: -74.2, timezone: 'America/Bogota' };
const CLOCK = { 'clock-city': 'Madrid', 'clock-12h': false, 'clock-date': true, 'clock-show-city': true, 'clock-seconds': false, 'clock-foot': true, 'clock-sun': false };
const OLD = { city: 'Madrid', timezone: 'Europe/Madrid' };

describe('the clock', () => {
    test('is saved as before when where its city is cannot be found, having asked once', async () => {
        const out: any = { ...OLD };
        await form(CLOCK).readClock(out, OLD);
        expect(out).toEqual({ ...OLD, hour12: false, showDate: true, showCity: true, showSeconds: false });
        expect(asked).toHaveLength(1);
    });

    test('saved without where its city is looks it up once, for the sun and the sky of its views', async () => {
        cities = [BOGOTA, MADRID];
        const out: any = { ...OLD };
        await form(CLOCK).readClock(out, OLD);
        expect([out.latitude, out.longitude]).toEqual([40.4165, -3.7026]);
        expect(asked).toHaveLength(1);
    });

    test('keeps that its owner wants no foot, and nothing once they do', async () => {
        const out: any = { ...OLD };
        await form({ ...CLOCK, 'clock-foot': false }).readClock(out, OLD);
        expect(out.showFoot).toBe(false);
        await form(CLOCK).readClock(out, OLD);
        expect('showFoot' in out).toBe(false);
    });

    test('with the sun turned on looks up where its city is, the one in its own time zone', async () => {
        cities = [BOGOTA, MADRID];
        const out: any = { ...OLD };
        await form({ ...CLOCK, 'clock-sun': true }).readClock(out, OLD);
        expect(out.showSun).toBe(true);
        expect([out.latitude, out.longitude]).toEqual([40.4165, -3.7026]);
    });

    test('that knows where its city is does not ask again', async () => {
        const old = { ...OLD, latitude: 1, longitude: 2 };
        const out: any = { ...old };
        await form({ ...CLOCK, 'clock-sun': true }).readClock(out, old);
        expect([out.latitude, out.longitude]).toEqual([1, 2]);
        expect(asked).toEqual([]);
    });

    test('moved to another city forgets where the last one was', async () => {
        const old = { ...OLD, latitude: 1, longitude: 2 };
        const out: any = { ...old };
        await form({ ...CLOCK, 'clock-city': 'Nowhere' }).readClock(out, old);
        expect(out.latitude).toBeUndefined();
        expect(out.longitude).toBeUndefined();
    });

    test('keeps the other zones, and none when the last was removed', async () => {
        const modal = form(CLOCK);
        modal._clockZones = [{ city: 'Tokyo', timezone: 'Asia/Tokyo' }];
        const out: any = { ...OLD };
        await modal.readClock(out, OLD);
        expect(out.zones).toEqual([{ city: 'Tokyo', timezone: 'Asia/Tokyo' }]);
        modal._clockZones = [];
        await modal.readClock(out, OLD);
        expect(out.zones).toBeUndefined();
    });

    test('keeps the other zones in the order their rows were dragged into', async () => {
        const modal = form(CLOCK);
        const zone = (city: string) => ({ city, timezone: 'UTC' });
        modal._clockZones = [zone('New York'), zone('Tokyo'), zone('London')];
        // London dragged to the top: each row still names the zone it was drawn from.
        const rows = [2, 0, 1].map(i => ({ dataset: { zone: String(i) } }));
        modal.shadowRoot.querySelectorAll = (sel: string) => (sel === '#clock-zones .zone-row' ? rows : []);
        const out: any = { ...OLD };
        // The preview reads the form at every change, before and at the save.
        await modal.readClock(out, OLD);
        await modal.readClock(out, OLD);
        expect(out.zones.map((z: { city: string }) => z.city)).toEqual(['London', 'New York', 'Tokyo']);
    });
});

describe('saving while the window moves on', () => {
    const item = (id: number) => ({ id, type: 'widget', content: JSON.stringify({ widgetId: 'clock', ...OLD }) });

    test('writes the item it was pressed on and leaves the one opened meanwhile alone', async () => {
        const { dashboardStore } = await import('../../../store/dashboardStore');
        const real = dashboardStore.updateItem;
        const written: { id?: number; content?: string }[] = [];
        dashboardStore.updateItem = (async (patch: { id?: number; content?: string }) => { written.push(patch); }) as typeof real;
        try {
            cities = [MADRID];
            const modal = form(CLOCK);
            let closed = 0;
            modal.close = () => { closed++; };
            modal.currentItem = item(1);
            modal._clockZones = [{ city: 'Tokyo', timezone: 'Asia/Tokyo' }];
            const saving = modal.save();
            // As open() does for the next item, before the city has been found.
            modal._opening++;
            modal.currentItem = item(2);
            modal._clockZones = [];
            await saving;
            expect(written.map(w => w.id)).toEqual([1]);
            expect(JSON.parse(written[0].content!).zones.map((z: { city: string }) => z.city)).toEqual(['Tokyo']);
            expect(modal._clockZones).toEqual([]);
            expect(closed).toBe(0);
        } finally {
            dashboardStore.updateItem = real;
        }
    });
});

describe('the weather', () => {
    const WEATHER = { 'weather-days': '4', 'weather-forecast': true };
    const MADRID_AT = { city: 'Madrid', latitude: 40.4, longitude: -3.7 };
    const LONDON_AT = { city: 'London', latitude: 51.5, longitude: -0.1 };
    const withPlaces = (fields: Record<string, string | boolean>, places: object[]) => {
        const modal: any = form(fields);
        modal._weatherPlaces = places;
        return modal;
    };

    test('saves only what was turned off', () => {
        const out: any = {};
        withPlaces({ ...WEATHER, 'weather-show-hourly': false, 'weather-show-sun': true }, [MADRID_AT]).readWeather(out);
        expect(out).toEqual({ ...MADRID_AT, showForecast: true, forecastDays: 4, show: { hourly: false } });
    });

    test('keeps the first place as its own and the others after it', () => {
        const out: any = {};
        withPlaces(WEATHER, [MADRID_AT, LONDON_AT]).readWeather(out);
        expect([out.city, out.latitude, out.longitude]).toEqual(['Madrid', 40.4, -3.7]);
        expect(out.places).toEqual([LONDON_AT]);
    });

    test('with no place left has none to show, and its older others go with it', () => {
        const out: any = { ...MADRID_AT, places: [LONDON_AT] };
        withPlaces(WEATHER, []).readWeather(out);
        expect([out.city, out.latitude, out.longitude, out.places]).toEqual(['', 0, 0, undefined]);
    });

    test('with everything back on has nothing left to say', () => {
        const out: any = { show: { hourly: false } };
        withPlaces({ ...WEATHER, 'weather-show-hourly': true }, [MADRID_AT]).readWeather(out);
        expect(out.show).toBeUndefined();
    });
});

describe('the monitoring', () => {
    test('trades the one switch of its averages for what was turned off', () => {
        const out: any = { showNode: false, items: [4], itemOrder: [4, 2] };
        form({ 'monitor-show-uptime': false, 'monitor-show-latency': true, 'monitor-show-beats': false }).readMonitor(out);
        expect(out.showNode).toBeUndefined();
        expect(out.show).toEqual({ uptime: false, beats: false });
        // The list of services had not arrived: what was chosen stays.
        expect([out.items, out.itemOrder]).toEqual([[4], [4, 2]]);
    });
});

describe('the title', () => {
    test('follows the city picked, until it has a name of its own', () => {
        for (const [title, then] of [['', 'Lisbon'], ['Madrid', 'Lisbon'], ['Office', 'Office']]) {
            const modal = new Modal();
            const input = { value: title };
            modal.shadowRoot.getElementById = (id: string) => (id === 'widget-title' ? input : null);
            modal.nameAfter('Lisbon', 'Madrid');
            expect(input.value).toBe(then);
        }
    });
});

describe('the size on the board', () => {
    const size = (widgetId: string, w: number, h: number) =>
        new Grid().applyResizeConstraints(w, h, { type: 'widget', content: JSON.stringify({ widgetId }) });

    test.each(['clock', 'weather'])('%s can grow, and is two columns wide at least', id => {
        expect(size(id, 5, 3)).toEqual({ w: 5, h: 3 });
        expect(size(id, 1, 1)).toEqual({ w: 2, h: 1 });
    });
});
