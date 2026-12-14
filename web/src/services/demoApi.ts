/**
 * Synthetic values for the API widget in the demo.
 *
 * The demo has no backend, so `/api/widget/api-fetch` has nowhere to go: the
 * widget would sit there reporting a failed request, which is a poor advert for
 * a widget whose whole point is showing live numbers.
 *
 * Values are derived from the requested path and the clock, so they climb
 * slowly rather than jumping about between refreshes, and a reload shows the
 * same figures a visitor saw a moment ago.
 *
 * Pure module on purpose — no window, no storage, no i18n — so it can be tested
 * directly, like demoMonitor.
 */

/**
 * Counters the demo's own widgets ask for, with a believable starting point and
 * how fast each one climbs per minute. Anything not listed still gets a stable
 * number, so a visitor who configures their own widget sees it working too.
 */
const SERIES: Record<string, { base: number; perMinute: number }> = {
    // AdGuard Home — the demo's network tile.
    num_dns_queries: { base: 184_320, perMinute: 47 },
    num_blocked_filtering: { base: 23_871, perMinute: 9 },
    // A document archive, as one is set up from its preset.
    documents_total: { base: 1_284, perMinute: 0 },
    documents_inbox: { base: 7, perMinute: 0 },
    // The media library.
    movies: { base: 1_126, perMinute: 0 },
    series: { base: 214, perMinute: 0 },
    episodes: { base: 9_480, perMinute: 0 },
};

/**
 * Arrays, for the widget's list view. The demo had only ever shown its metric
 * view, so a visitor had no way to see that the same widget can render rows.
 */
const LISTS: Record<string, unknown[]> = {
    records: [
        { title: 'Cosmos — S02E04', status: 'downloading' },
        { title: 'The Blue Planet — S01E08', status: 'downloading' },
        { title: 'Chef’s Table — S06E02', status: 'queued' },
        { title: 'Formula 1 — Round 12', status: 'queued' },
        { title: 'Planet Earth III — S01E05', status: 'queued' },
    ],
    recentlyAdded: [
        { title: 'Big Buck Bunny', kind: 'movie' },
        { title: 'Sintel', kind: 'movie' },
        { title: 'Pioneer One — S01E06', kind: 'episode' },
        { title: 'Tears of Steel', kind: 'movie' },
        { title: 'Caminandes', kind: 'movie' },
    ],
};

/** Minutes elapsed in the current day — the clock the counters run on. */
function minuteOfDay(now: number): number {
    const d = new Date(now);
    return d.getHours() * 60 + d.getMinutes();
}

/** Small stable number for a path we have no series for. */
function stableFallback(path: string): number {
    let hash = 0;
    for (let i = 0; i < path.length; i++) {
        hash = (hash * 31 + path.charCodeAt(i)) % 9973;
    }
    return hash % 500;
}

/**
 * Answers a widget's request for a set of field paths.
 *
 * Mirrors what the real endpoint returns: a map from the path asked for to the
 * value found. A path we don't recognise gets a number rather than nothing —
 * an empty answer would render as a dash and look broken.
 */
export function demoApiValues(paths: string[], now: number = Date.now()): Record<string, unknown> {
    const minutes = minuteOfDay(now);
    const values: Record<string, unknown> = {};

    for (const path of paths) {
        if (!path) continue;
        if (LISTS[path]) {
            values[path] = LISTS[path];
            continue;
        }
        const series = SERIES[path];
        values[path] = series
            ? series.base + series.perMinute * minutes
            : stableFallback(path);
    }
    return values;
}

/** The points an API widget's chart would have kept: thirty days of hours, growing to what its figure says now. */
export function demoApiHistory(path: string, now: number = Date.now()): [number, number][] {
    const last = Number(demoApiValues([path], now)[path]) || 0;
    const hour = Math.floor(now / 3600_000) * 3600;
    const hours = 30 * 24;
    return Array.from({ length: hours }, (_, i) => {
        const left = (hours - 1 - i) / hours;
        // Falls behind the figure the further back, in steps, as a thing that is added to now and then.
        const grown = last * (1 - 0.14 * left - 0.012 * Math.abs(Math.sin(i / 37)) * left * 4);
        return [hour - (hours - 1 - i) * 3600, Math.round(grown)];
    });
}

/**
 * The one session the demo has: the visitor's own, so the "Active sessions"
 * card has something to show. Closing it does nothing, there is nobody to
 * sign out.
 */
export function demoSessions(now: number = Date.now()): Array<{
    id: number; current: boolean; created_at: string; last_seen: string; expires_at: string;
    remember: boolean; user_agent: string; ip: string;
}> {
    return [{
        id: 1,
        current: true,
        created_at: new Date(now - 3600_000).toISOString(),
        last_seen: new Date(now).toISOString(),
        expires_at: new Date(now + 30 * 86400_000).toISOString(),
        remember: false,
        user_agent: 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0',
        ip: '192.168.1.20',
    }];
}

/** The last hour of a machine, a point a minute: processor, memory, temperature, and bytes a second in and out. */
export function demoHealthHistory(now = Date.now()): [number, number, number, number, number, number][] {
    const last = Math.floor(now / 60_000);
    const wave = (minute: number, ...spans: number[]) => spans.reduce((sum, span) => sum + Math.sin(minute / span), 0) / spans.length;
    return Array.from({ length: 61 }, (_, i) => {
        const minute = last - 60 + i;
        const cpu = 30 + 17 * wave(minute, 3.1, 7.3, 17) + 6 * wave(minute, 1.3);
        return [minute * 60, Math.round(cpu), Math.round(52 + 5 * wave(minute, 23)), Math.round(46 + cpu / 6),
            Math.round(1.8e6 + 1.3e6 * wave(minute, 4.7, 11)), Math.round(3e5 + 2e5 * wave(minute, 2.9, 13))];
    });
}

/** Each core, the load and the disks, for the views that draw them. */
export function demoHostMore(want: string): Record<string, unknown> {
    const gb = 1024 ** 3;
    const disk = (mount: string, used: number, size: number) => ({ mount, used: used * gb, size: size * gb, pct: Math.round((used / size) * 100) });
    return {
        ok: true,
        ...(want === 'cores' ? { cores: [34, 12, 58, 21, 9, 44, 17, 26], loads: [1.1, 0.9, 0.8] } : {}),
        ...(want === 'disks' ? { disks: [disk('/', 71, 118), disk('/mnt/media', 2_870, 3_726), disk('/mnt/backup', 610, 1_863)] } : {}),
    };
}

/** The programs that use that machine most. */
export function demoProcesses(): { name: string; cpu: number }[] {
    const use = (base: number) => Math.round((base + Math.random() * base * 0.2) * 10) / 10;
    return [{ name: 'jellyfin', cpu: use(14) }, { name: 'immich-ml', cpu: use(9) }, { name: 'postgres', cpu: use(5) }, { name: 'caddy', cpu: use(1.5) }, { name: 'lastboard', cpu: use(0.4) }];
}
