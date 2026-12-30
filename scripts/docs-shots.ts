/**
 * Regenerates every screenshot in docs/assets from a running copy of the app.
 *
 *   bun scripts/docs-shots.ts            # all of them
 *   bun scripts/docs-shots.ts home p-*   # only the ones matching
 *   KEEP=1 bun scripts/docs-shots.ts     # leave the instance up to poke at it
 *
 * Docker, Proxmox and the services the status page watches are invented: the
 * rig serves them itself, so a run never touches anybody's real containers.
 * The other service widgets are photographed in the demo, whose readings the
 * adapters themselves made of invented services.
 *
 * Why this exists: the screenshots used to be taken by hand, one at a time,
 * over months. They ended up at sixteen different widths, all at 1x — a 313px
 * image stretched to 720 in the docs column — with the interface in two
 * languages and three accent colours, and they aged the moment anything was
 * redesigned. Re-shooting them was expensive enough that nobody did it.
 *
 * So the whole set is generated instead: one throwaway instance seeded with
 * a full board (docs-board.ts), one browser, one framing rule,
 * everything at 2x. Re-shooting after a redesign is this command.
 *
 * The instance is disposable (a temp database on a spare port) and is torn
 * down at the end. Nothing here touches your own data.
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { tmpdir } from 'node:os';
import { fillBoard } from './docs-board';

// ── The look every screenshot shares ────────────────────────────────────────
const ACCENT = '#e8520e';      // CodigoSH brand orange, so docs and site agree
const LANG = 'en';             // the docs are English only
const THEME = 'dark';
const DPR = Number(process.env.DPR || 2);   // 1x is soft on every modern display
const PAD = 24;                // breathing room around a clipped element

const PORT = Number(process.env.PORT || 8097);
const CDP_PORT = Number(process.env.CDP_PORT || 9224);
const APP = `http://localhost:${PORT}/`;
const OUT_DIR = 'docs/assets';
const PVE_PORT = Number(process.env.PVE_PORT || 8198);   // the stand-in hypervisor
const PVE_PORT_2 = Number(process.env.PVE_PORT_2 || 8199); // a second one, so the summary exists
const DOCKER_PORT = Number(process.env.DOCKER_PORT || 8210);   // the first invented Docker host
const DOCKER_PORT_2 = Number(process.env.DOCKER_PORT_2 || 8211); // the second
const SERVICES_PORT = Number(process.env.SERVICES_PORT || 8212); // the services the status page watches
const DEAD_PORT = Number(process.env.DEAD_PORT || 8213);         // nothing listens here: the one service that is down
const ADGUARD_PORT = Number(process.env.ADGUARD_PORT || 8214);   // a stand-in AdGuard Home
const MYSPEED_PORT = Number(process.env.MYSPEED_PORT || 8215);   // a stand-in MySpeed
const DEMO_PORT = Number(process.env.DEMO_PORT || 8216);         // the same program as a demo, for the services with no stand-in here
const DEMO_APP = `http://localhost:${DEMO_PORT}/demo`;
/** The port a machine of the stand-in hypervisor answers on: its VMID above this. */
const ANSWER_BASE = 18000;
const WORK = join(tmpdir(), 'lastboard-docs-shots');
const BIN = './bin/lastboard';

/** A service tile of the demo: where it goes on the board, its service, its name and its settings. */
type DemoTile = { at: [x: number, y: number, w: number, h: number]; service: string; icon?: string; title: string;
    url: string; values?: Record<string, string>; show?: Record<string, boolean> };

type Shot = {
    /** File name without extension, as referenced from the docs. */
    name: string;
    /** Viewport, in CSS pixels. */
    w?: number;
    h?: number;
    /** Runs in the page to reach the state being photographed. */
    act?: string;
    /** Element to frame. Omitted means the whole viewport. */
    clip?: string;
    /** Padding around the clipped element. */
    pad?: number;
    /** Extra settle time for anything that loads on demand. */
    wait?: number;
    /**
     * Rasterization density. A widget tile is only ~280 CSS pixels wide, so at
     * 2x it would still be upscaled in a 720px docs column; shooting it at 4x
     * renders the text and icons at that size instead of stretching them.
     */
    dpr?: number;
    /**
     * Small pieces — a single widget — are composed onto a canvas of one fixed
     * shape instead of being handed to the docs at their own size.
     *
     * A clock tile is ~280 CSS pixels wide in the app. Published on its own it
     * was stretched across a 720px column and read as something enormous, which
     * is exactly what a screenshot must not do: it has to say how big the thing
     * actually is. On the canvas it sits at a size close to life, centred, with
     * the same margin every other exhibit gets — so the whole set looks like one
     * family rather than a pile of crops.
     */
    exhibit?: boolean;
    /**
     * Photographed before the instance has an account — the Setup Wizard only
     * exists until someone finishes it, so it has to be caught on the way in.
     */
    beforeSetup?: boolean;
    /**
     * Re-sizes the window to `window.__gridBottom`, which the shot's own `act`
     * measures. For the full-page shots, where the right height is whatever
     * the board happens to need today and a number in this file goes stale the
     * next time a tile is added.
     */
    fitHeight?: boolean;
    /** Taken in the demo instead, on a board that holds these service tiles and nothing else. */
    demo?: DemoTile[];
    /**
     * Gives one widget another size or look for this picture alone. A starter
     * tile is small on purpose, and a close-up of it shows little of what the
     * widget does. It is moved under the board while it is photographed, so it
     * covers nothing, and put back afterwards.
     */
    dress?: { widget: string; w: number; h: number; look?: Record<string, string> };
};

// Reaching into the app from outside: the pieces live in shadow roots, so the
// selectors are written as expressions rather than plain CSS.
const TOPBAR = `document.querySelector('app-topbar').shadowRoot`;
const DRAWER = `document.querySelector('app-right-drawer').shadowRoot`;
const openSettings = (section: string) => `
  ${TOPBAR}.querySelector('#drawer-toggle').click();
  await sleep(700);
  ${DRAWER}.querySelector('.right-drawer__menu-item[data-section="${section}"]').click();
  await sleep(900);`;
/** Goes to a page of the section that is open, by the row or the button that leads there. */
const openRow = (path: string) => `
  ${until('the way to ' + path, `return ${DRAWER}.querySelector('settings-content')?.shadowRoot?.querySelector('button[data-to="${path}"], app-button[data-to="${path}"]');`, 20000)}
  ${DRAWER}.querySelector('settings-content').shadowRoot.querySelector('button[data-to="${path}"], app-button[data-to="${path}"]').click();
  await sleep(700);`;
/** The page of the settings that is open, without the menu. */
const SETTINGS_PAGE = `${DRAWER}.querySelector('settings-content').shadowRoot.querySelector('.set-page')`;

/**
 * Waits, inside the page, for a condition — and says which one never came. A
 * fixed sleep is a bet that the page is drawn by then; this is the page saying
 * so. Not arriving is an error with a name, never a photograph of what was
 * there instead.
 */
const until = (what: string, cond: string, ms = 90000) => `
  { let ok = false;
    for (let i = 0; i < ${Math.round(ms / 250)} && !ok; i++) { ok = !!(() => { ${cond} })(); if (!ok) await sleep(250); }
    if (!ok) throw new Error('${what} never settled'); }`;

/** The shadow root of one of the full-screen pages. */
const PAGE = (tag: string) => `document.querySelector('${tag}').shadowRoot`;

/** The four indicators drawn with figures, the chart drawn, and something to attend to — the overview, ready. */
const overviewReady = (tag: string, needsAttention = true) => until(`the ${tag} overview`, `
    const root = ${PAGE(tag)};
    const figures = [...root.querySelectorAll('.hero .fig__v b')].map((e) => e.textContent.trim());
    // The chart and what needs a look share the first row, in that order.
    return figures.length === 4 && figures.every((f) => f && f !== '—')
        && root.querySelector('.chart svg path') && ${needsAttention ? "root.querySelector('.cols')?.children[1]?.querySelector('button.row')" : 'true'};`);

/**
 * The addresses of the stand-in services, dressed in the ones a household would
 * have: they run on this machine, and a manual that prints 127.0.0.1 and a port
 * teaches the wrong thing. Done on the text once the page is drawn, just before
 * the picture, because the page prints the address it was given.
 */
const maskServices = (tag: string) => `
  { const walker = document.createTreeWalker(${PAGE(tag)}, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        n.nodeValue = n.nodeValue.replace(/http:\\/\\/127\\.0\\.0\\.1:(\\d+)\\/?([a-z-]*)/g, (m, port, slug) => 'https://' + (port === '${DEAD_PORT}' ? 'immich' : slug) + '.home.lan');
    } }`;

/** The addresses of the invented Docker hosts under `root`, dressed the same way: the second is a server elsewhere. */
const maskDockerHosts = (root: string) => `
  { const walker = document.createTreeWalker(${root}, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        n.nodeValue = n.nodeValue.replace(/127\\.0\\.0\\.1:(\\d+)/g, (m, port) => port === '${DOCKER_PORT_2}' ? '203.0.113.10:2375' : '192.168.1.20:2375');
    } }`;

/** The window that adds services to the board, drawn with its rows, and every address asked and answered. */
const windowReady = () => until('the window that adds services', `
    const root = document.querySelector('detect-services-modal')?.shadowRoot;
    if (!root || !root.querySelector('#dt-create')) return false;
    // A machine opened at its console has no address to ask, and so no answer to wait for.
    const asked = [...root.querySelectorAll('.row--add')].filter((r) => !r.querySelector('.row__addr--console'));
    return asked.length > 0 && asked.every((r) => r.querySelector('.row__health')?.textContent.trim());`);

/**
 * The window prints the address it was given, and the stand-ins run on this machine: dressed, on
 * the text, in what a household would have. For the machines of the hypervisor the number after
 * `base` is the VMID, which is the last part of the address they would have.
 */
const maskWindow = (to: string, base = 0) => `
  { const walker = document.createTreeWalker(document.querySelector('detect-services-modal').shadowRoot, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        n.nodeValue = n.nodeValue.replace(/http:\\/\\/127\\.0\\.0\\.1:(\\d+)/g, (m, port) => '${to}'.replace('$1', String(Number(port) - ${base})))
            .replace(/127\\.0\\.0\\.1/g, '192.168.1.20');
    } }`;

/** A tab of a full-screen page, opened. */
const openPageTab = (tag: string, tab: string) => `
  { const t = ${PAGE(tag)}.querySelector('#tabs [data-tab="${tab}"]');
    if (!t) throw new Error('no ${tab} tab on ${tag}');
    t.click(); await sleep(900); }`;

/** A card of the page whose text matches, clicked — the side panel opens on it. */
const openCard = (tag: string, match: string, cardSel = '.unit') => `
  { let hit = null;
    for (let i = 0; i < 80 && !hit; i++) { hit = [...${PAGE(tag)}.querySelectorAll('${cardSel}')].find((c) => /${match}/i.test(c.textContent || '')); if (!hit) await sleep(250); }
    if (!hit) throw new Error('no card for ${match} on ${tag}');
    hit.click(); }
  ${until('the side panel', `return ${PAGE(tag)}.getElementById('drawer')?.classList.contains('on');`, 20000)}
  await sleep(1200);`;

/**
 * The card on the board that holds a given widget, for framing one tile.
 *
 * What it hands back is the card's box with the name pill added to it: the pill sits
 * half over the card's top edge, and a frame cut at the card would take the name's
 * upper half off the picture.
 */
/**
 * The cards of the service widgets with these titles, framed together: both
 * tiles are the same element, told apart by the name on their pill. Fails out
 * loud when one is missing, so a shot is never of the wrong tile.
 */
const serviceTiles = (...titles: string[]) =>
    `(() => {
        const grid = document.querySelector('bookmark-grid').shadowRoot;
        const cards = ${JSON.stringify(titles)}.map((t) => {
            const card = [...grid.querySelectorAll('widget-service')].map((w) => w.closest('.bookmark-grid__card'))
                .find((c) => c.querySelector('.widget-title')?.textContent.trim() === t);
            if (!card) throw new Error('no service tile called ' + t + ' on the board — was it seeded?');
            return card;
        });
        return { getBoundingClientRect() {
            const boxes = cards.flatMap((c) => [c, c.querySelector('.widget-title')].filter(Boolean).map((e) => e.getBoundingClientRect()));
            const left = Math.min(...boxes.map((b) => b.left)), top = Math.min(...boxes.map((b) => b.top));
            return new DOMRect(left, top, Math.max(...boxes.map((b) => b.right)) - left, Math.max(...boxes.map((b) => b.bottom)) - top);
        } };
    })()`;

/** One picture of the demo's service tiles, framed together. */
const demoShot = (name: string, tiles: DemoTile[]): Shot => ({
    name, exhibit: true, demo: tiles, clip: serviceTiles(...tiles.map((t) => t.title)), pad: 0, dpr: 3, h: 1300, wait: 1500,
});

const IMMICH = { service: 'immich', url: 'http://192.168.1.9:2283' };
const PIHOLE = { service: 'pihole', icon: 'pi-hole', url: 'http://192.168.1.3' };
const HOUSE = { service: 'homeassistant', icon: 'home-assistant', url: 'http://192.168.1.8:8123' };
const SONARR = { service: 'sonarr', url: 'http://192.168.1.7:8989' };
const RADARR = { service: 'radarr', url: 'http://192.168.1.7:7878' };
const TORRENTS = { service: 'qbittorrent', url: 'http://192.168.1.7:8080' };
const JELLYFIN = { service: 'jellyfin', url: 'http://192.168.1.7:8096' };
const BACKUPS = { service: 'pbs', icon: 'proxmox-backup-server', url: 'https://192.168.1.5:8007' };
/** What somebody ticked in Entities, in their order. */
const ENTITIES = JSON.stringify({ order: ['scene.movie', 'light.living', 'sensor.living_t', 'light.kitchen', 'switch.coffee', 'binary_sensor.kitchen_window', 'light.bed', 'binary_sensor.bed_window', 'binary_sensor.front', 'light.hall'] });

const tile = (widgetTag: string) =>
    `(() => {
        const el = document.querySelector('bookmark-grid').shadowRoot.querySelector('${widgetTag}');
        // Named on purpose: a bare null.closest() aborted a whole run once, and
        // the eleven shots queued behind this one were never taken.
        if (!el) throw new Error('no ${widgetTag} on the board — was it seeded?');
        const card = el.closest('.bookmark-grid__card');
        const pill = card.querySelector('.widget-title');
        return { getBoundingClientRect() {
            const b = card.getBoundingClientRect();
            if (!pill) return b;
            const top = Math.min(b.top, pill.getBoundingClientRect().top);
            return new DOMRect(b.left, top, b.width, b.bottom - top);
        } };
    })()`;

/** Section names as they appear in the settings nav, and the file each becomes. */
const SETTINGS_SECTIONS: [string, string][] = [
    ['account', 'p-profile'],
    ['theme', 'p-look-feel'],
    ['personalization', 'p-personalization'],
    ['users', 'p-users'],
    ['monitoring', 'p-monitoring'],
    ['notifications', 'p-notifications'],
    ['proxmox', 'p-proxmox'],
    ['docker', 'p-docker'],
    ['data', 'p-data'],
    ['advanced', 'p-advanced'],
    ['about', 'p-about'],
];

const SHOTS: Shot[] = [
    // ── Before there is an account ──────────────────────────────────────
    {
        // English is picked in the wizard rather than forced through the
        // browser: the page reads the browser's locale and Chrome's --lang did
        // not move it, and choosing it here is what a reader outside Spain does
        // anyway. The accent is the product's default blue — this screen runs
        // before any preference exists, and dressing it in the brand's orange
        // would be staging something no first run ever shows.
        name: 'setup', w: 1280, h: 900, beforeSetup: true, wait: 1500, pad: 56,
        clip: `document.querySelector('.setup-container')`,
        act: `const sel = document.getElementById('language');
              sel.value = 'en';
              sel.dispatchEvent(new CustomEvent('change', { detail: 'en', bubbles: true }));
              await sleep(1200);`,
    },

    // ── The board itself ────────────────────────────────────────────────
    // Long enough for the API tile to answer: caught early it draws its
    // error state, and the board is the image everything else leads with.
    // Tall enough for the whole board, measured rather than guessed: the tiles
    // end 840px down at this width. At 760 the bottom row was sliced through the
    // middle — the Docker widget's rows ran off the edge — and the top bar was
    // dropping its right-hand button as well.
    // Tall enough for the row the Proxmox widget added — measured from the
    // grid itself rather than guessed, because at 880 and again at 1060 the
    // lead image of the whole manual was publishing a tile sliced in half.
    {
        name: 'home', w: 1600, h: 1060, wait: 3000,
        // The board's picture ends where its even rows end: the API tile and the
        // service tiles hang below them, on rows of their own, so its close-up exists without it
        // spoiling the shape of the board the whole manual leads with.
        act: `const grid = document.querySelector('bookmark-grid').shadowRoot;
              const cards = [...grid.querySelectorAll('.bookmark-grid__card')].filter((c) => !c.querySelector('widget-api, widget-service'));
              const bottom = Math.max(...cards.map((c) => c.getBoundingClientRect().bottom));
              window.__gridBottom = Math.ceil(bottom + 20);`,
        fitHeight: true,
    },
    { name: 'mobile', w: 430, h: 880 },

    // ── Settings, one per section, all framed identically ───────────────
    ...SETTINGS_SECTIONS.map(([section, name]) => ({
        name, w: 1600, h: 940,
        // The hosts here run on this machine, and a manual showing 127.0.0.1
        // teaches the wrong thing: an address in a row is dressed for the
        // photograph in the one a reader would have.
        act: openSettings(section) + (section === 'docker' ? `
            const sheet = ${DRAWER}.querySelector('settings-content').shadowRoot;
            ${maskDockerHosts('sheet')}
            await sleep(200);` : ''),
        clip: `${DRAWER}.querySelector('.right-drawer__sheet')`,
    })),

    // ── One widget per tile, framed the same way ────────────────────────
    // pad 0: any margin here catches the neighbouring tile, and the figure
    // frame in the docs supplies the breathing room anyway.
    { name: 'w-time', exhibit: true, clip: tile('widget-clock'), pad: 0, dpr: 4, h: 2900, dress: { widget: 'clock', w: 4, h: 2 } },
    { name: 'w-weather', exhibit: true, clip: tile('widget-weather'), pad: 0, dpr: 4, h: 2900, wait: 1500, dress: { widget: 'weather', w: 4, h: 3 } },
    // Bars, not the mini chart: the hour of history it draws is not there yet on a server just started.
    { name: 'w-telemetry', exhibit: true, clip: tile('widget-telemetry'), pad: 0, dpr: 4, h: 2900, wait: 1500, dress: { widget: 'telemetry', w: 3, h: 1, look: { figures: 'bar' } } },
    { name: 'w-notepad', exhibit: true, clip: tile('widget-notepad'), pad: 0, dpr: 4 },
    { name: 'w-markdown', exhibit: true, clip: tile('widget-markdown'), pad: 0, dpr: 4 },

    // ── The two widgets that only mean anything with live data ──────────
    // Taller viewport, not a longer wait: these three sit on the fifth row and a
    // 900px window leaves them below the fold, where the board never mounts them
    // — so the wait found nothing to wait for and the close-up was captured on a
    // tile that only started loading when the screenshot forced it to render.
    { name: 'w-monitor', exhibit: true, clip: tile('widget-monitor'), pad: 0, dpr: 4, h: 1300, wait: 2500 },
    { name: 'w-api', exhibit: true, clip: tile('widget-api'), pad: 0, dpr: 4, h: 1300, wait: 1800 },
    // The service tiles live one above the other from the tenth row, under everything else: side
    // by side they would be shrunk to a third of the canvas and nothing in them could be read.
    { name: 'w-service', exhibit: true, clip: serviceTiles('AdGuard', 'Internet'), pad: 0, dpr: 2, h: 2300, wait: 2500 },
    { name: 'w-adguard', exhibit: true, clip: serviceTiles('AdGuard'), pad: 0, dpr: 3, h: 2300, wait: 2500 },
    { name: 'w-myspeed', exhibit: true, clip: serviceTiles('Internet'), pad: 0, dpr: 3, h: 2300, wait: 2500 },

    demoShot('w-immich', [
        { ...IMMICH, at: [1, 1, 6, 2], title: 'Latest photos', values: { view: 'photos' } },
        { ...IMMICH, at: [1, 3, 3, 2], title: 'On this day', values: { view: 'photos', which: 'today' } },
        { ...IMMICH, at: [4, 3, 3, 2], title: 'Immich' },
    ]),
    demoShot('w-pihole', [{ ...PIHOLE, at: [1, 1, 6, 3], title: 'Pi-hole' }]),
    demoShot('w-pihole-server', [{ ...PIHOLE, at: [1, 1, 6, 2], title: 'Lists and server', values: { view: 'server' } }]),
    demoShot('w-homeassistant', [
        { ...HOUSE, at: [1, 1, 6, 3], title: 'Home' },
        { ...HOUSE, at: [1, 4, 6, 2], title: 'Temperatures', values: { view: 'chart' } },
    ]),
    demoShot('w-homeassistant-controls', [{ ...HOUSE, at: [1, 1, 6, 2], title: 'Rooms', values: { view: 'rooms', entities: ENTITIES }, show: { controls: true } }]),
    demoShot('w-sonarr-radarr', [
        { ...SONARR, at: [1, 1, 3, 2], title: 'This week', values: { view: 'next' } },
        { ...RADARR, at: [4, 1, 3, 2], title: 'Radarr' },
        { ...SONARR, at: [1, 3, 3, 2], title: 'Coming episodes', values: { view: 'covers' } },
        { ...RADARR, at: [4, 3, 3, 2], title: 'Coming movies', values: { view: 'covers' } },
    ]),
    demoShot('w-qbittorrent', [
        { ...TORRENTS, at: [1, 1, 6, 2], title: 'qBittorrent' },
        { ...TORRENTS, at: [1, 3, 6, 2], title: 'Torrents', values: { view: 'downloads' } },
    ]),
    demoShot('w-jellyfin', [
        { ...JELLYFIN, at: [1, 1, 6, 2], title: 'Now playing', values: { view: 'playing' } },
        { ...JELLYFIN, at: [1, 3, 6, 2], title: 'Recently added', values: { view: 'recent' } },
    ]),
    demoShot('w-pbs', [
        { ...BACKUPS, at: [1, 1, 6, 2], title: 'Backups' },
        { ...BACKUPS, at: [1, 3, 6, 2], title: 'Backed up machines', values: { view: 'machines' } },
    ]),

    // ── Docker, when a Docker-compatible API is available ───────────────
    { name: 'w-docker', exhibit: true, clip: tile('widget-docker'), pad: 0, dpr: 4, h: 1300, wait: 2500 },
    {
        // Tall enough that the dialog is not made to scroll: it now holds the title, the
        // hosts, seven containers and the switch for new ones, and a shorter window cut it
        // off under the list.
        name: 'w-p-docker', w: 1500, h: 1400, pad: 0, wait: 1200,
        act: `${TOPBAR}.querySelector('#edit-toggle').click(); await sleep(900);
              const grid = document.querySelector('bookmark-grid').shadowRoot;
              const card = grid.querySelector('widget-docker').closest('.bookmark-grid__card');
              card.querySelector('.kebab-btn').click(); await sleep(600);
              grid.querySelector('#kebab-menu .menu-edit').click(); await sleep(1800);
              // The dialog caps its own height and scrolls inside; for the photograph it
              // is let grow to what it holds, so the switch for new containers and the
              // refresh field are not left under the fold.
              document.querySelector('widget-config-modal').shadowRoot.querySelector('dialog').style.maxHeight = 'none';
              await sleep(500);`,
        clip: `document.querySelector('widget-config-modal').shadowRoot.querySelector('dialog')`,
    },

    // ── The menus you reach them from ───────────────────────────────────
    {
        // On the exhibit canvas, and shot at 4x: the menu is only ~180 CSS px
        // wide, so left as a bare crop it arrives in the docs as a small image
        // stretched across the column — soft, with type twice the size of the
        // paragraph beside it.
        name: 'm-addnew', w: 1400, h: 800, pad: 0, exhibit: true, dpr: 4,
        act: `${TOPBAR}.querySelector('#edit-toggle').click(); await sleep(600);
              ${TOPBAR}.querySelector('#add-toggle').click(); await sleep(500);`,
        clip: `${TOPBAR}.querySelector('#add-menu')`,
    },

    {
        name: 'm-dashboards', w: 1400, h: 800, pad: 0, wait: 700, exhibit: true, dpr: 4,
        // The switcher lives inside the top bar's shadow root, not the document.
        act: `const sw = ${TOPBAR}.querySelector('dashboard-switcher').shadowRoot;
              sw.querySelector('.switcher-trigger').click(); await sleep(800);`,
        clip: `${TOPBAR}.querySelector('dashboard-switcher').shadowRoot.querySelector('.switcher-dropdown')`,
    },

    {
        // The manager the switcher's last row opens: rename and delete beside the handle.
        name: 'm-dashboard-manager', w: 1400, h: 800, pad: 0, wait: 700, exhibit: true, dpr: 2,
        act: `const sw = ${TOPBAR}.querySelector('dashboard-switcher').shadowRoot;
              sw.querySelector('.switcher-trigger').click(); await sleep(700);
              const manage = sw.querySelector('.switcher-manage-btn');
              if (!manage) throw new Error('the switcher has no manage button');
              manage.click();
              for (let i = 0; i < 25 && !document.querySelector('dashboard-manager-modal')?.shadowRoot?.querySelector('.sheet'); i++) await sleep(200);
              // A clipped capture loses the blur the window puts behind it.
              document.querySelector('bookmark-grid').style.filter = 'blur(24px)';
              await sleep(600);`,
        clip: `document.querySelector('dashboard-manager-modal').shadowRoot.querySelector('.sheet')`,
    },
    {
        // Sharing the board with somebody: one bookmark hidden, two widgets with data given and the rest waiting.
        name: 'm-share', w: 1600, h: 1000, wait: 3000,
        act: `const csrf = document.cookie.match(/csrf_token=([^;]+)/)[1];
              const call = (path, init) => fetch('/api/dashboards' + path, { ...init, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf } }).then(r => r.json());
              const board = (await call('')).find(d => d.is_default).id;
              const items = await fetch('/api/dashboard?dashboard_id=' + board).then(r => r.json());
              const of = (i) => typeof i.content === 'string' ? JSON.parse(i.content) : i.content;
              const seen = Object.fromEntries(items.filter(i => i.type === 'widget').map(i => [i.id, !['docker', 'proxmox', 'api', 'service'].includes(of(i).widgetId)]));
              seen[items.find(i => of(i).label === 'Portainer' || i.type === 'bookmark').id] = false;
              const ana = (await call('/' + board + '/shares')).find(p => p.name === 'ana').id;
              await call('/' + board + '/shares', { method: 'PUT', body: JSON.stringify({ people: [{ id: ana, active: true, items: seen }] }) });
              document.querySelector('share-page').open({ sel: String(board) });`,
    },

    // ── The three pages that watch your infrastructure ──────────────────
    // They share one shell — header, tabs, four indicators, an inventory and a
    // side panel — so each is photographed the same way: the overview, the
    // inventory, and one item opened in the panel. The chart on an overview
    // draws what the page has seen since it was opened, so each shot waits
    // for it instead of guessing how long that takes.
    {
        // Ends under the projects, before the Hosts card: that card prints the
        // address each host was added with, and these run on this machine.
        // Given time for the chart to gather a line: it draws what happened
        // since the page opened, one reading every ten seconds.
        name: 'docker-overview', w: 1600, h: 900, wait: 800,
        act: `${TOPBAR}.querySelector('#docker-toggle').click();
              ${overviewReady('docker-page')}
              await sleep(35000);
              ${maskDockerHosts(PAGE('docker-page'))}`,
    },
    {
        name: 'docker-containers', w: 1600, h: 1000, wait: 800,
        act: `${TOPBAR}.querySelector('#docker-toggle').click();
              ${overviewReady('docker-page')}
              ${openPageTab('docker-page', 'containers')}
              ${until('the container cards', `return ${PAGE('docker-page')}.querySelectorAll('.unit').length === 11;`, 30000)}`,
    },
    {
        // One container opened: its figures, its health, its image and ports, and the buttons.
        name: 'docker-container', w: 1600, h: 1000, wait: 800,
        act: `${TOPBAR}.querySelector('#docker-toggle').click();
              ${overviewReady('docker-page')}
              ${openPageTab('docker-page', 'containers')}
              ${until('the container cards', `return ${PAGE('docker-page')}.querySelectorAll('.unit').length === 11;`, 30000)}
              ${openCard('docker-page', 'jellyfin')}`,
    },
    {
        name: 'proxmox-overview', w: 1600, h: 1000, wait: 800,
        act: `${TOPBAR}.querySelector('#proxmox-toggle').click();
              ${overviewReady('proxmox-page', false)}`,
    },
    {
        name: 'proxmox-machines', w: 1600, h: 1000, wait: 800,
        act: `${TOPBAR}.querySelector('#proxmox-toggle').click();
              ${overviewReady('proxmox-page', false)}
              ${openPageTab('proxmox-page', 'machines')}
              ${until('the machine cards', `return ${PAGE('proxmox-page')}.querySelectorAll('.unit').length > 8;`, 30000)}`,
    },
    {
        // Opens on the one machine that is stopped, because that is what this
        // page does that the Proxmox console does not: it names the service
        // that went down with its container.
        name: 'proxmox-machine', w: 1600, h: 1000, wait: 800,
        act: `${TOPBAR}.querySelector('#proxmox-toggle').click();
              ${overviewReady('proxmox-page', false)}
              ${openPageTab('proxmox-page', 'machines')}
              ${until('the machine cards', `return ${PAGE('proxmox-page')}.querySelectorAll('.unit').length > 8;`, 30000)}
              ${openCard('proxmox-page', 'plex')}`,
    },
    {
        // The window that proposes a host's containers as bookmarks, opened from the page's header.
        name: 'docker-add-services', w: 1500, h: 1000, pad: 0, wait: 900,
        act: `${TOPBAR}.querySelector('#docker-toggle').click();
              ${overviewReady('docker-page')}
              ${PAGE('docker-page')}.querySelector('#hp-detect').click();
              ${windowReady()}
              ${maskWindow('http://192.168.1.20:$1')}`,
        clip: `document.querySelector('detect-services-modal').shadowRoot.querySelector('dialog')`,
    },
    {
        name: 'proxmox-add-machines', w: 1500, h: 1000, pad: 0, wait: 900,
        act: `${TOPBAR}.querySelector('#proxmox-toggle').click();
              ${overviewReady('proxmox-page', false)}
              ${PAGE('proxmox-page')}.querySelector('#hp-detect').click();
              ${until('the host dropdown', `return !!document.querySelector('detect-services-modal')?.shadowRoot?.querySelector('#dt-host');`)}
              // The first hypervisor has a bookmark for every machine, so there is nothing to add there: the
              // photograph is of the second, picked in the window's own dropdown as a person would.
              { const pick = document.querySelector('detect-services-modal').shadowRoot.querySelector('#dt-host');
                const other = JSON.parse(pick.getAttribute('data-options')).find((o) => o.value !== pick.value);
                pick.value = other.value;
                pick.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
                await sleep(600); }
              ${windowReady()}
              ${maskWindow('http://192.168.1.$1', ANSWER_BASE)}`,
        clip: `document.querySelector('detect-services-modal').shadowRoot.querySelector('dialog')`,
    },
    {
        name: 'monitor-overview', w: 1600, h: 1000, wait: 800,
        act: `${TOPBAR}.querySelector('#monitor-toggle').click();
              ${overviewReady('monitor-page')}`,
    },
    {
        name: 'monitor-services', w: 1600, h: 1000, wait: 800,
        act: `${TOPBAR}.querySelector('#monitor-toggle').click();
              ${overviewReady('monitor-page')}
              ${openPageTab('monitor-page', 'services')}
              ${until('the service cards', `return ${PAGE('monitor-page')}.querySelectorAll('.unit').length >= 9;`, 30000)}
              ${maskServices('monitor-page')}`,
    },
    {
        // The service that went down more than once, opened: its availability
        // over a day, a week and a month, and the chart of how it answered.
        name: 'monitor-service', w: 1600, h: 1000, wait: 800,
        act: `${TOPBAR}.querySelector('#monitor-toggle').click();
              ${overviewReady('monitor-page')}
              ${openPageTab('monitor-page', 'services')}
              ${until('the service cards', `return ${PAGE('monitor-page')}.querySelectorAll('.unit').length >= 9;`, 30000)}
              ${openCard('monitor-page', 'nextcloud')}
              ${until('the response chart', `return ${PAGE('monitor-page')}.querySelector('#dr-body .chart svg path');`, 30000)}
              ${maskServices('monitor-page')}`,
    },
    {
        name: 'monitor-outages', w: 1600, h: 1000, wait: 800,
        act: `${TOPBAR}.querySelector('#monitor-toggle').click();
              ${overviewReady('monitor-page')}
              ${openPageTab('monitor-page', 'outages')}
              ${until('the outages grid', `return ${PAGE('monitor-page')}.querySelectorAll('.og__r').length > 4;`, 30000)}`,
    },
    {
        // The page the "active sessions" row of the profile opens.
        name: 'p-sessions', w: 1500, h: 950, pad: 0, wait: 900,
        act: openSettings('account') + `
              ${openRow('account/ses')}
              await sleep(1200);`,
        clip: SETTINGS_PAGE,
    },

    // Taller than the rest: this tile sits on the seventh row, and a widget
    // below the fold is never mounted, so the wait would find nothing to wait
    // for and the close-up would catch a tile that had not loaded.
    { name: 'w-proxmox', exhibit: true, clip: tile('widget-proxmox'), pad: 0, dpr: 4, h: 1750, wait: 2500 },

    // ── Editing the board ───────────────────────────────────────────────
    {
        // Same board as the lead shot, so it is measured the same way.
        name: 'edit-mode', w: 1600, h: 1060, wait: 700, fitHeight: true,
        act: `${TOPBAR}.querySelector('#edit-toggle').click(); await sleep(700);
              const grid = document.querySelector('bookmark-grid').shadowRoot;
              const cards = [...grid.querySelectorAll('.bookmark-grid__card')].filter((c) => !c.querySelector('widget-api, widget-service'));
              window.__gridBottom = Math.ceil(Math.max(...cards.map((c) => c.getBoundingClientRect().bottom)) + 20);`,
    },
    {
        // What deleting a section asks, with the switch that keeps what is inside turned on: the
        // message above it changes to say what will happen. It is opened the way the tile's menu
        // opens it, on the first section that has something in it.
        name: 'm-delete-section', w: 1400, h: 800, pad: 0, wait: 700,
        act: `${TOPBAR}.querySelector('#edit-toggle').click(); await sleep(600);
              { const grid = document.querySelector('bookmark-grid');
                const sections = [...grid.shadowRoot.querySelectorAll('.bookmark-grid__section')];
                const full = sections.find((el) => el.querySelector('.bookmark-grid__card'));
                if (!full) throw new Error('no section with something inside to delete');
                await grid._deleteItem(Number(full.dataset.id));
                ${until('the confirmation', `return document.querySelector('confirmation-modal')?.shadowRoot?.getElementById('cm-toggle');`)}
                document.querySelector('confirmation-modal').shadowRoot.getElementById('cm-toggle').click();
                await sleep(500); }`,
        clip: `document.querySelector('confirmation-modal').shadowRoot.querySelector('dialog')`,
    },
    {
        name: 'm-bookmark', w: 1500, h: 950, pad: 0, wait: 600,
        act: `${TOPBAR}.querySelector('#edit-toggle').click(); await sleep(500);
              ${TOPBAR}.querySelector('#add-toggle').click(); await sleep(400);
              ${TOPBAR}.querySelector('[data-action="add-bookmark"]').click(); await sleep(900);`,
        clip: `document.querySelector('add-bookmark-modal').shadowRoot.querySelector('dialog')`,
    },
    {
        name: 'm-icons', w: 1500, h: 950, pad: 0, wait: 900,
        act: `${TOPBAR}.querySelector('#edit-toggle').click(); await sleep(500);
              ${TOPBAR}.querySelector('#add-toggle').click(); await sleep(400);
              ${TOPBAR}.querySelector('[data-action="add-bookmark"]').click(); await sleep(900);
              const m = document.querySelector('add-bookmark-modal').shadowRoot;
              m.querySelector('#icon-trigger-btn').click(); await sleep(1400);
              // The search box sits one component deeper, inside <icon-picker>.
              const picker = m.querySelector('#icon-modal-component').shadowRoot
                  .querySelector('#icon-picker-component').shadowRoot;
              const search = picker.querySelector('input');
              search.focus(); search.value = 'jellyfin';
              search.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
              await sleep(2200);`,
        // The picker lives inside the bookmark modal's shadow root, not in the document.
        clip: `document.querySelector('add-bookmark-modal').shadowRoot.querySelector('#icon-modal-component').shadowRoot.querySelector('dialog')`,
    },

    // The Personalize tab, with the widget drawn beside it.
    {
        name: 'w-p-look', w: 1500, h: 980, pad: 0, wait: 900,
        act: `${TOPBAR}.querySelector('#edit-toggle').click(); await sleep(900);
              const grid = document.querySelector('bookmark-grid').shadowRoot;
              const card = grid.querySelector('widget-monitor').closest('.bookmark-grid__card');
              card.querySelector('.kebab-btn').click(); await sleep(600);
              grid.querySelector('#kebab-menu .menu-edit').click(); await sleep(1800);
              const tab = document.querySelector('widget-config-modal').shadowRoot.querySelector('[data-tab="customization"]');
              if (!tab) throw new Error('the settings have no Personalize tab');
              tab.click(); await sleep(600);`,
        clip: `document.querySelector('widget-config-modal').shadowRoot.querySelector('dialog')`,
    },

    // ── Widget settings, opened from the tile's own menu ─────────────────
    ...[['w-p-monitor', 'widget-monitor'], ['w-api-conf', 'widget-api'], ['w-p-proxmox', 'widget-proxmox']].map(([name, tag]) => ({
        // Tall enough that every tile is on the board before its menu is
        // opened: the Proxmox one lives on the seventh row.
        name, w: 1500, h: name === 'w-p-proxmox' ? 1750 : 980, pad: 0, wait: 900,
        // Two clicks, not one: the tile's button opens a small menu, and it is
        // that menu's Edit entry which opens the settings. Clicking only the
        // first one is why these shots came out empty the first time round.
        act: `${TOPBAR}.querySelector('#edit-toggle').click(); await sleep(900);
              const grid = document.querySelector('bookmark-grid').shadowRoot;
              const card = grid.querySelector('${tag}').closest('.bookmark-grid__card');
              const kebab = card.querySelector('.kebab-btn');
              if (!kebab) throw new Error('no menu button on the ${tag} tile');
              kebab.click(); await sleep(600);
              const edit = grid.querySelector('#kebab-menu .menu-edit');
              if (!edit) throw new Error('the tile menu has no Edit entry');
              edit.click();
              for (let i = 0; i < 25; i++) {
                  const d = document.querySelector('widget-config-modal')?.shadowRoot?.querySelector('dialog');
                  if (d && d.open) break;
                  await sleep(200);
              }`,
        clip: `document.querySelector('widget-config-modal').shadowRoot.querySelector('dialog')`,
    })),
    {
        // The AdGuard tile's settings, on the Connection tab. Like the Proxmox
        // card, the address box is dressed in the one a reader types: the
        // stand-in answers on this machine, and the manual should not teach
        // 127.0.0.1. The credential box shows the dots of the one saved.
        name: 'w-p-service', w: 1500, h: 2300, pad: 0, wait: 900,
        act: `${TOPBAR}.querySelector('#edit-toggle').click(); await sleep(900);
              const grid = document.querySelector('bookmark-grid').shadowRoot;
              const card = [...grid.querySelectorAll('widget-service')].map((w) => w.closest('.bookmark-grid__card'))
                  .find((c) => c.querySelector('.widget-title')?.textContent.trim() === 'AdGuard');
              if (!card) throw new Error('no AdGuard service tile on the board');
              card.scrollIntoView({ block: 'center' }); await sleep(300);
              const kebab = card.querySelector('.kebab-btn');
              if (!kebab) throw new Error('no menu button on the AdGuard tile');
              kebab.click(); await sleep(600);
              const edit = grid.querySelector('#kebab-menu .menu-edit');
              if (!edit) throw new Error('the tile menu has no Edit entry');
              edit.click();
              const modal = () => document.querySelector('widget-config-modal')?.shadowRoot;
              let url = null;
              for (let i = 0; i < 40 && !(url = modal()?.getElementById('svc-url')); i++) await sleep(200);
              if (!url) throw new Error('the service settings never showed an address box');
              url.value = 'http://192.168.1.2:3000';
              await sleep(300);`,
        clip: `document.querySelector('widget-config-modal').shadowRoot.querySelector('dialog')`,
    },

    {
        // A Docker agent host's form, with a token already saved: dots, nothing to reveal.
        // The hosts are the account's, so the form is in Preferences → Docker.
        name: 'w-p-docker-host', w: 1500, h: 980, pad: 0, wait: 900,
        act: openSettings('docker') + `
              const sheet = ${DRAWER}.querySelector('settings-content').shadowRoot;
              const rows = [...sheet.querySelectorAll('[data-docker-host]')];
              const agent = rows.find((r) => r.textContent.includes('NAS'));
              if (!agent) throw new Error('the seeded agent host is not listed');
              agent.click();
              await sleep(700);
              const box = sheet.getElementById('docker-token');
              if (!box || box.value === '') throw new Error('the token box is empty: the saved token was not seen');
              await sleep(300);`,
        clip: SETTINGS_PAGE,
    },
    {
        // The permissions of a new account, from the Homelab profile with one of them changed.
        name: 'p-user-permissions', w: 1500, h: 1100, pad: 0, wait: 900,
        act: openSettings('users') + `
              const sheet = ${DRAWER}.querySelector('settings-content').shadowRoot;
              ${openRow('users/new')}
              const card = sheet.querySelector('[data-action="user-profile"][data-profile="homelab"]');
              if (!card) throw new Error('no Homelab card on the page of an account');
              card.click();
              await sleep(300);
              ${openRow('users/new/perms')}
              // Docker down to "View", so the picture shows a profile that was touched.
              sheet.querySelector('[data-action="user-level"][data-perm="docker"][data-level="1"]').click();
              await sleep(500);
              if (sheet.querySelector('[data-perm="docker"][data-level="1"]')?.getAttribute('aria-checked') !== 'true') throw new Error('the permission did not change');`,
        clip: SETTINGS_PAGE,
    },
    {
        // Server Health pointed at another server: the source, its address and the test.
        name: 'w-telemetry-conf', w: 1500, h: 980, pad: 0, wait: 900,
        act: `${TOPBAR}.querySelector('#edit-toggle').click(); await sleep(900);
              const grid = document.querySelector('bookmark-grid').shadowRoot;
              const card = grid.querySelector('widget-telemetry').closest('.bookmark-grid__card');
              const kebab = card.querySelector('.kebab-btn');
              if (!kebab) throw new Error('no menu button on the widget-telemetry tile');
              kebab.click(); await sleep(600);
              grid.querySelector('#kebab-menu .menu-edit').click();
              for (let i = 0; i < 25; i++) {
                  const d = document.querySelector('widget-config-modal')?.shadowRoot?.querySelector('dialog');
                  if (d && d.open) break;
                  await sleep(200);
              }
              const root = document.querySelector('widget-config-modal').shadowRoot;
              const sel = root.getElementById('telemetry-source');
              if (!sel) throw new Error('the Server Health settings have no source selector');
              sel.value = 'glances';
              sel.dispatchEvent(new CustomEvent('change', { detail: 'glances', bubbles: true }));
              await sleep(400);
              const url = root.getElementById('tel-url');
              url.value = 'http://192.168.1.20:61208'; await sleep(300);`,
        clip: `document.querySelector('widget-config-modal').shadowRoot.querySelector('dialog')`,
    },
];

/** The starter board's hypervisor: one node, and the container a bookmark needs. */
const PVE_SINGLE = [
        { type: 'node', node: 'pve', status: 'online', cpu: 0.14, mem: 22548578304, maxmem: 34359738368, disk: 412316860416, maxdisk: 1000204886016, maxcpu: 16, uptime: 3628800 },
        { type: 'lxc', vmid: 100, name: 'jellyfin', node: 'pve', status: 'running', cpu: 0.121, mem: 2254857830, maxmem: 4294967296, uptime: 1382400 },
        { type: 'lxc', vmid: 101, name: 'nextcloud', node: 'pve', status: 'running', cpu: 0.043, mem: 1932735283, maxmem: 4294967296, uptime: 1382400 },
        { type: 'qemu', vmid: 102, name: 'home-assistant', node: 'pve', status: 'running', cpu: 0.089, mem: 3113851289, maxmem: 4294967296, uptime: 1209600 },
        { type: 'lxc', vmid: 103, name: 'pihole', node: 'pve', status: 'running', cpu: 0.011, mem: 214748364, maxmem: 1073741824, uptime: 1382400 },
        { type: 'lxc', vmid: 104, name: 'paperless', node: 'pve', status: 'running', cpu: 0.061, mem: 1503238553, maxmem: 3221225472, uptime: 950400 },
        { type: 'qemu', vmid: 105, name: 'immich', node: 'pve', status: 'running', cpu: 0.382, mem: 8375186227, maxmem: 12884901888, uptime: 604800 },
        // Stopped, and a bookmark points at it: the page says which service
        // that costs, and the widget lifts it to the top of the tile.
        { type: 'lxc', vmid: 106, name: 'plex', node: 'pve', status: 'stopped', cpu: 0, mem: 0, maxmem: 4294967296, uptime: 0 },
        { type: 'lxc', vmid: 107, name: 'vaultwarden', node: 'pve', status: 'running', cpu: 0.008, mem: 322122547, maxmem: 1073741824, uptime: 1382400 },
        { type: 'lxc', vmid: 108, name: 'uptime-kuma', node: 'pve', status: 'running', cpu: 0.029, mem: 644245094, maxmem: 1073741824, uptime: 1296000 },
        { type: 'qemu', vmid: 900, name: 'debian-12-template', node: 'pve', status: 'stopped', template: 1 },
        { type: 'storage', storage: 'local', node: 'pve', plugintype: 'dir', disk: 19327352832, maxdisk: 100931731456, shared: 0 },
        { type: 'storage', storage: 'local-lvm', node: 'pve', plugintype: 'lvmthin', disk: 431677874176, maxdisk: 955630223360, shared: 0 },
        { type: 'storage', storage: 'tank', node: 'pve', plugintype: 'zfspool', disk: 7477813964800, maxdisk: 11982492172288, shared: 0 },
        { type: 'storage', storage: 'backups', node: 'pve', plugintype: 'pbs', disk: 4266133552005, maxdisk: 4398046511104, shared: 1 },
    ];

/**
 * A second hypervisor, and deliberately a different shape: three nodes that
 * call themselves a cluster, so the summary can show the one distinction it
 * makes — "Cluster - Nodes: 3" against a single node — instead of two tiles
 * that look alike. It also carries what the summary is for: a machine that is
 * down with a bookmark on it, one down without, and machines no bookmark
 * claims, which is the third card.
 */
const PVE_CLUSTER = [
    { type: 'node', node: 'ceres', status: 'online', cpu: 0.31, mem: 51539607552, maxmem: 68719476736, disk: 268435456000, maxdisk: 2000398934016, maxcpu: 32, uptime: 8640000 },
    { type: 'node', node: 'vesta', status: 'online', cpu: 0.18, mem: 27917287424, maxmem: 68719476736, disk: 214748364800, maxdisk: 2000398934016, maxcpu: 32, uptime: 8640000 },
    { type: 'node', node: 'pallas', status: 'online', cpu: 0.64, mem: 60129542144, maxmem: 68719476736, disk: 322122547200, maxdisk: 2000398934016, maxcpu: 32, uptime: 1209600 },
    { type: 'lxc', vmid: 200, name: 'forgejo', node: 'ceres', status: 'running', cpu: 0.074, mem: 2147483648, maxmem: 4294967296, uptime: 5184000 },
    { type: 'qemu', vmid: 201, name: 'nextcloud-aio', node: 'ceres', status: 'running', cpu: 0.152, mem: 6442450944, maxmem: 8589934592, uptime: 5184000 },
    { type: 'lxc', vmid: 202, name: 'ntfy', node: 'vesta', status: 'running', cpu: 0.004, mem: 134217728, maxmem: 536870912, uptime: 5184000 },
    { type: 'lxc', vmid: 203, name: 'linkwarden', node: 'vesta', status: 'running', cpu: 0.021, mem: 751619276, maxmem: 2147483648, uptime: 2592000 },
    { type: 'qemu', vmid: 204, name: 'openwebui', node: 'pallas', status: 'running', cpu: 0.412, mem: 12884901888, maxmem: 17179869184, uptime: 604800 },
    { type: 'lxc', vmid: 205, name: 'audiobookshelf', node: 'pallas', status: 'running', cpu: 0.033, mem: 966367641, maxmem: 2147483648, uptime: 2592000 },
    { type: 'lxc', vmid: 206, name: 'freshrss', node: 'vesta', status: 'running', cpu: 0.017, mem: 402653184, maxmem: 1073741824, uptime: 3456000 },
    // Down, and nothing points at it: someone turned it off on purpose. Its
    // hypervisor is therefore NOT flagged, while the other one is, which is
    // the distinction the summary exists to draw - and with exactly two
    // machines down the widget shows both kinds plus a running one in the
    // two rows it gets beside its neighbours.
    { type: 'lxc', vmid: 207, name: 'staging-runner', node: 'pallas', status: 'stopped', cpu: 0, mem: 0, maxmem: 2147483648, uptime: 0 },
    { type: 'storage', storage: 'local', node: 'ceres', plugintype: 'dir', disk: 24696061952, maxdisk: 100931731456, shared: 0 },
    { type: 'storage', storage: 'ceph-pool', node: 'ceres', plugintype: 'rbd', disk: 9895604649984, maxdisk: 17592186044416, shared: 1 },
    { type: 'storage', storage: 'ceph-pool', node: 'vesta', plugintype: 'rbd', disk: 9895604649984, maxdisk: 17592186044416, shared: 1 },
    { type: 'storage', storage: 'ceph-pool', node: 'pallas', plugintype: 'rbd', disk: 9895604649984, maxdisk: 17592186044416, shared: 1 },
];

/**
 * A hypervisor that is not real, so the pictures can be published.
 *
 * The Docker shots point at whatever Docker API the machine happens to have,
 * and that works because the widget is photographed with a couple of test
 * containers. Proxmox is different: pointing this at anyone's actual cluster
 * would publish the names of the machines their household runs on. So the rig
 * serves the two endpoints the integration reads, with a cluster invented to
 * match the starter board — including one container left stopped, because the
 * page's whole argument is the sentence it writes about it.
 */
function startFakeProxmox(port: number, resources: any[]): { close: () => void } {

    // An hour of RRD data, so the sparklines in a machine's sheet have a shape.
    // `stopped` is not a detail: a machine that is down has to show a line that
    // falls to the floor and stays there, or the picture of its sheet argues
    // against the words beside it.
    const rrd = (base: number, stopped = false) => Array.from({ length: 60 }, (_, i) => ({
        time: Math.floor(Date.now() / 1000) - (60 - i) * 60,
        cpu: stopped && i > 26 ? 0 : Math.max(0, base + Math.sin(i / 7) * base * 0.4) / 100,
        mem: stopped && i > 26 ? 0 : 2.1e9 + Math.sin(i / 11) * 2e8,
        maxmem: 4294967296,
        // A node reports these instead of mem/maxmem.
        memused: 21e9 + Math.sin(i / 11) * 2e9,
        memtotal: 32 * 2 ** 30,
    }));

    // What each node has been doing. A UPID is "UPID:<node>:<pid>:<pstart>:
    // <starttime>:<type>:<id>:<user>:" in hex, which is the shape the server
    // insists on before it asks for a log, so the invented ones keep it.
    const hex8 = (n: number) => n.toString(16).toUpperCase().padStart(8, '0');
    const tasksOf = (node: string) => {
        const now = Math.floor(Date.now() / 1000);
        const guests = resources.filter((r) => r.node === node && (r.type === 'lxc' || r.type === 'qemu'));
        const pick = (i: number) => guests[i % Math.max(1, guests.length)];
        // [type, guest index (-1 for none), user, minutes ago, minutes it took (0 = running), status]
        const plan: [string, number, string, number, number, string][] = [
            ['vzdump', -1, 'root@pam', 3, 0, ''],
            ['vzdump', 0, 'root@pam', 190, 4, 'OK'],
            ['qmstart', 1, 'ana@pve', 340, 0.2, 'OK'],
            ['vzshutdown', 2, 'root@pam', 620, 0.5, 'OK'],
            ['vzstart', 2, 'root@pam', 615, 0.1, 'OK'],
            ['aptupdate', -1, 'root@pam', 1500, 1, 'WARNINGS: 1'],
            ['vzdump', 1, 'root@pam', 1630, 12, 'job errors'],
            ['qmsnapshot', 0, 'marco@pve', 2900, 0.3, 'OK'],
        ];
        return plan.map(([type, gi, user, ago, took, status], i) => {
            const g = gi < 0 ? null : pick(gi);
            const id = g ? String(g.vmid) : '';
            const start = now - ago * 60;
            const upid = `UPID:${node}:${hex8(4000 + i * 37)}:${hex8(900000 + i * 911)}:${hex8(start)}:${type}:${id}:${user}:`;
            const running = took === 0;
            return {
                upid, node, pid: 4000 + i * 37, pstart: 900000 + i * 911, starttime: start, type, id, user,
                ...(running ? {} : { endtime: start + Math.round(took * 60), status }),
                vmid: g?.vmid,
            };
        });
    };
    const journal = (node: string) => {
        const when = new Date();
        const stamp = (minsAgo: number) => {
            const d = new Date(when.getTime() - minsAgo * 60000);
            const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
            return `${m} ${String(d.getDate()).padStart(2, ' ')} ${d.toTimeString().slice(0, 8)}`;
        };
        const body: [number, string][] = [
            [42, 'pvedaemon[1432]: <root@pam> starting task UPID:' + node + ':00000FA0:000DBBA0:6538A1F0:vzdump::root@pam:'],
            [41, 'pvescheduler[1210]: starting 1 replication job'],
            [30, 'systemd[1]: Started pvescheduler.service - Proxmox VE scheduler.'],
            [24, 'pmxcfs[1102]: [status] notice: received log'],
            [17, 'pveproxy[2011]: worker exit'],
            [16, 'pveproxy[1044]: worker 2230 started'],
            [9, 'smartd[742]: Device: /dev/sda [SAT], SMART Prefailure Attribute: 1 Raw_Read_Error_Rate changed from 100 to 99'],
            [3, 'pvedaemon[1433]: <root@pam> successful auth for user \'root@pam\''],
        ];
        return ['-- cursor: s=0a1b2c3d4e5f;i=1;b=7;m=1;t=1;x=2',
            ...body.map(([m, t]) => `${stamp(m)} ${node} ${t}`),
            '-- cursor: s=0a1b2c3d4e5f;i=2;b=7;m=2;t=2;x=3'];
    };
    const vzdumpLog = (vmid: string) => [
        `INFO: starting new backup job: vzdump ${vmid || 'all'} --storage local --mode snapshot --compress zstd`,
        `INFO: Starting Backup of VM ${vmid || '100'} (lxc)`,
        'INFO: Backup started at 2026-10-26 02:00:01',
        'INFO: status = running',
        'INFO: CT Name: backup-target',
        'INFO: including mount point rootfs (\'/\') in backup',
        'INFO: creating vzdump archive on local',
        'INFO: Total bytes written: 3221225472 (3.0GiB, 412MiB/s)',
        'INFO: archive file size: 1.12GB',
        'INFO: Finished Backup of VM ' + (vmid || '100') + ' (00:00:08)',
        'INFO: Backup job finished successfully',
        'TASK OK',
    ];

    const server = createServer((req, res) => {
        const url = new URL(req.url || '/', 'http://x');
        const path = url.pathname;
        res.setHeader('content-type', 'application/json');
        const taskLog = /^\/api2\/json\/nodes\/([^/]+)\/tasks\/([^/]+)\/(log|status)$/.exec(path);
        const taskList = /^\/api2\/json\/nodes\/([^/]+)\/tasks$/.exec(path);
        const journalReq = /^\/api2\/json\/nodes\/([^/]+)\/journal$/.exec(path);
        // Before the generic /status below, which answers for the NODE.
        if (taskLog) {
            const upid = decodeURIComponent(taskLog[2]);
            if (taskLog[3] === 'status') {
                const t = tasksOf(decodeURIComponent(taskLog[1])).find((k) => k.upid === upid);
                res.end(JSON.stringify({ data: { status: t && !('endtime' in t) ? 'running' : 'stopped', upid } }));
            } else {
                const lines = vzdumpLog(upid.split(':')[6] || '');
                res.end(JSON.stringify({ data: lines.map((t, i) => ({ n: i + 1, t })) }));
            }
        } else if (taskList) {
            const vmid = url.searchParams.get('vmid');
            const all = tasksOf(decodeURIComponent(taskList[1])).filter((t) => !vmid || String(t.vmid) === vmid);
            res.end(JSON.stringify({ data: all }));
        } else if (journalReq) {
            res.end(JSON.stringify({ data: journal(decodeURIComponent(journalReq[1])) }));
        } else if (/^\/api2\/json\/nodes\/[^/]+\/(lxc|qemu)\/\d+\/config$/.test(path)) {
            // What the window that adds machines to the board reads: a line in the notes saying where
            // the machine answers. The machines have no network of their own to report an address from.
            // Only a machine that runs says where it answers: a stopped one has nothing there to ask.
            const vmid = Number(path.split('/')[6]);
            const runs = resources.some((r) => r.vmid === vmid && r.status === 'running');
            res.end(JSON.stringify({ data: { description: runs ? `lastboard.url: http://127.0.0.1:${ANSWER_BASE + vmid}` : '' } }));
        } else if (path === '/api2/json/cluster/resources') {
            res.end(JSON.stringify({ data: resources }));
        } else if (path === '/api2/json/access/permissions') {
            res.end(JSON.stringify({ data: { '/': { 'VM.Audit': 1, 'VM.PowerMgmt': 1, 'Datastore.Audit': 1, 'Sys.Audit': 1 } } }));
        } else if (path.endsWith('/rrddata')) {
            const guest = resources.find((r) => path.includes(`/${r.vmid}/`));
            res.end(JSON.stringify({ data: rrd(12, guest?.status === 'stopped') }));
        } else if (path.endsWith('/status')) {
            res.end(JSON.stringify({ data: { uptime: 3628800, loadavg: ['0.62', '0.71', '0.68'], cpuinfo: { cores: 8, cpus: 16 } } }));
        } else {
            res.end(JSON.stringify({ data: null }));
        }
    });
    server.listen(port, '127.0.0.1');
    return { close: () => server.close() };
}


// ── Invented Docker hosts ───────────────────────────────────────────────────

interface FakeContainer {
    name: string; image: string; running: boolean; up: string; ports?: number[]; cpu: number; memMiB: number;
    project?: string; health?: 'healthy' | 'unhealthy'; exit?: number;
}
interface FakeDockerHost {
    name: string; cpus: number; memGiB: number; disk: { images: number; volumes: number; cache: number };
    containers: FakeContainer[];
}

const GiB = 1024 ** 3, MiB = 1024 ** 2;

/**
 * Two Docker hosts made up for the pictures. Like the hypervisors, they are
 * invented: pointing the rig at somebody's real daemon would publish the names
 * of what their household runs. Every container here is something a person with
 * a home server might run, and the two that need attention are there because
 * the page's overview is built around the list of what needs it.
 */
const DOCKER_HOSTS: FakeDockerHost[] = [
    {
        name: 'Home server', cpus: 8, memGiB: 16,
        disk: { images: 11.4 * GiB, volumes: 7.6 * GiB, cache: 2.1 * GiB },
        containers: [
            { name: 'jellyfin', image: 'jellyfin/jellyfin:10.10', running: true, up: 'Up 12 days (healthy)', health: 'healthy', ports: [8096], cpu: 51, memMiB: 812, project: 'media' },
            { name: 'immich-server', image: 'ghcr.io/immich-app/immich-server:release', running: true, up: 'Up 12 days (healthy)', health: 'healthy', ports: [2283], cpu: 34, memMiB: 1240, project: 'immich' },
            { name: 'immich-postgres', image: 'postgres:16-alpine', running: true, up: 'Up 12 days (healthy)', health: 'healthy', cpu: 9, memMiB: 214, project: 'immich' },
            { name: 'immich-redis', image: 'redis:7-alpine', running: true, up: 'Up 12 days', cpu: 3, memMiB: 24, project: 'immich' },
            { name: 'vaultwarden', image: 'vaultwarden/server:1.32', running: true, up: 'Up 12 days (healthy)', health: 'healthy', ports: [8222], cpu: 2, memMiB: 38 },
            { name: 'syncthing', image: 'syncthing/syncthing:1.29', running: true, up: 'Up 4 days', ports: [8384], cpu: 19, memMiB: 96 },
            { name: 'paperless-worker', image: 'ghcr.io/paperless-ngx/paperless-ngx:2.13', running: false, up: 'Exited (137) 2 hours ago', exit: 137, cpu: 0, memMiB: 0, project: 'paperless' },
            { name: 'nextcloud', image: 'nextcloud:30-apache', running: false, up: 'Exited (0) 3 days ago', exit: 0, cpu: 0, memMiB: 0 },
        ],
    },
    {
        name: 'Cloud VPS', cpus: 4, memGiB: 4,
        disk: { images: 2.3 * GiB, volumes: 0.9 * GiB, cache: 0.4 * GiB },
        containers: [
            { name: 'caddy', image: 'caddy:2-alpine', running: true, up: 'Up 31 days', ports: [443], cpu: 6, memMiB: 42 },
            { name: 'uptime-kuma', image: 'louislam/uptime-kuma:1', running: true, up: 'Up 31 days (healthy)', health: 'healthy', ports: [3001], cpu: 27, memMiB: 148 },
            { name: 'freshrss', image: 'freshrss/freshrss:1.25', running: true, up: 'Up 9 days (unhealthy)', health: 'unhealthy', ports: [8080], cpu: 4, memMiB: 61 },
        ],
    },
];

/** A reading that moves a little with the clock, so the page's history is a line and not a ruler. */
const wobble = (base: number, seed: string) => base * (1 + 0.22 * Math.sin(Date.now() / 7000 + seed.length));

/** The part of the Docker Engine API the page reads, answering for one invented host. */
function startFakeDocker(port: number, host: FakeDockerHost): { close: () => void } {
    const key = (c: FakeContainer) => new Bun.CryptoHasher('sha256').update(`${host.name}/${c.name}`).digest('hex');
    const byId = (id: string) => host.containers.find((c) => key(c).startsWith(id));
    const started = (c: FakeContainer) => new Date(Date.now() - parseInt(c.up.match(/\d+/)?.[0] || '1', 10) * 86400_000).toISOString();
    const server = createServer((req, res) => {
        const url = new URL(req.url || '/', 'http://x');
        // The client may ask for a versioned path, as Docker clients do.
        const path = url.pathname.replace(/^\/v[0-9.]+/, '');
        const json = (body: unknown, status = 200) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
        if (req.method === 'GET' && path === '/containers/json') {
            return json(host.containers.map((c, i) => ({
                Id: key(c), Names: [`/${c.name}`], Image: c.image, State: c.running ? 'running' : 'exited', Status: c.up,
                Created: 1756000000 + i * 3600,
                Ports: (c.ports || []).map((p) => ({ IP: '0.0.0.0', PrivatePort: p, PublicPort: p, Type: 'tcp' })),
                Labels: c.project ? { 'com.docker.compose.project': c.project } : {},
            })));
        }
        if (req.method === 'GET' && path === '/info') {
            return json({ ID: 'invented', Name: host.name, NCPU: host.cpus, MemTotal: Math.round(host.memGiB * GiB) });
        }
        if (req.method === 'GET' && path === '/system/df') {
            const n = host.containers.length;
            return json({
                LayersSize: Math.round(host.disk.images),
                Images: Array.from({ length: n }, (_, i) => ({ Size: Math.round(host.disk.images / n), SharedSize: 0, Containers: i % 4 === 3 ? 0 : 1 })),
                Containers: host.containers.map((c) => ({ SizeRw: c.running ? 0 : 60 * MiB, State: c.running ? 'running' : 'exited' })),
                Volumes: [{ UsageData: { Size: Math.round(host.disk.volumes * 0.8), RefCount: 1 } }, { UsageData: { Size: Math.round(host.disk.volumes * 0.2), RefCount: 0 } }],
                BuildCache: [{ Size: Math.round(host.disk.cache), InUse: false }],
            });
        }
        const stats = path.match(/^\/containers\/([^/]+)\/stats$/);
        if (req.method === 'GET' && stats) {
            const c = byId(stats[1]);
            if (!c) return json({ message: 'No such container' }, 404);
            const system = 1_000_000_000;
            return json({
                cpu_stats: { cpu_usage: { total_usage: 5_000_000_000 + Math.round(wobble(c.cpu, c.name) / 100 * system) }, system_cpu_usage: 90_000_000_000 + system * host.cpus, online_cpus: host.cpus },
                precpu_stats: { cpu_usage: { total_usage: 5_000_000_000 }, system_cpu_usage: 90_000_000_000 },
                memory_stats: { usage: Math.round(wobble(c.memMiB, c.name + 'm') * MiB), limit: Math.round(host.memGiB * GiB) },
            });
        }
        const one = path.match(/^\/containers\/([^/]+)\/json$/);
        if (req.method === 'GET' && one) {
            const c = byId(one[1]);
            if (!c) return json({ message: 'No such container' }, 404);
            const volume = `${c.name}-data`;
            return json({
                Id: key(c), Name: `/${c.name}`, Created: started(c),
                State: { Status: c.running ? 'running' : 'exited', ExitCode: c.exit ?? 0, StartedAt: started(c), FinishedAt: c.running ? '0001-01-01T00:00:00Z' : new Date(Date.now() - 7200_000).toISOString(), ...(c.health ? { Health: { Status: c.health } } : {}) },
                RestartCount: 0, Config: { Image: c.image, Env: ['TZ=Europe/Lisbon', 'PUID=1000'], Tty: true },
                HostConfig: { RestartPolicy: { Name: 'unless-stopped' } },
                Mounts: c.name === 'jellyfin'
                    ? [{ Type: 'bind', Source: '/srv/media', Destination: '/media', RW: false }, { Type: 'volume', Name: 'jellyfin-config', Source: '/var/lib/docker/volumes/jellyfin-config/_data', Destination: '/config', RW: true }]
                    : [{ Type: 'volume', Name: volume, Source: `/var/lib/docker/volumes/${volume}/_data`, Destination: '/data', RW: true }],
                NetworkSettings: {
                    Ports: Object.fromEntries((c.ports || []).map((p) => [`${p}/tcp`, [{ HostIp: '0.0.0.0', HostPort: String(p) }]])),
                    Networks: { [c.project ? `${c.project}_default` : 'bridge']: { IPAddress: '172.18.0.' + (2 + host.containers.indexOf(c)) } },
                },
            });
        }
        const logs = path.match(/^\/containers\/([^/]+)\/logs$/);
        if (req.method === 'GET' && logs) {
            const c = byId(logs[1]);
            if (!c) return json({ message: 'No such container' }, 404);
            const lines = ['starting up', `listening on :${(c.ports || [8080])[0]}`, 'loaded configuration from /config', 'database is ready',
                'GET /health 200 2ms', 'GET /api/status 200 4ms', 'GET /health 200 1ms',
                ...(c.health === 'unhealthy' ? ['health check failed: connection refused', 'health check failed: connection refused'] : ['GET /health 200 2ms']),
                ...(c.exit === 137 ? ['worker killed: out of memory'] : [])];
            res.setHeader('content-type', 'text/plain');
            return void res.end(lines.map((l, i) => `${new Date(Date.now() - (lines.length - i) * 20_000).toISOString()} ${l}`).join('\n') + '\n');
        }
        if (req.method === 'POST' && /^\/containers\/[^/]+\/(start|stop|restart)$/.test(path)) { res.statusCode = 204; return void res.end(); }
        json({ message: 'page not found' }, 404);
    });
    server.listen(port, '127.0.0.1');
    return { close: () => server.close() };
}

/**
 * Listeners where the invented Docker containers publish a port and where the stand-in
 * hypervisor's machines say they answer, so the window that adds them to the board can be
 * photographed with its addresses answering, as they do for a person whose services run.
 *
 * Only on ports that are free: if something real already listens on one, the rig does not
 * go and ask it, and says so (see `busy`).
 */
function startAnswerers(ports: number[]): { close: () => void; busy: number[] } {
    const busy: number[] = [];
    const servers = ports.map((p) => {
        const server = createServer((_, res) => { res.statusCode = 200; res.end('ok'); });
        // A port the rig may not open at all (below 1024) is not something real answering: only EADDRINUSE is.
        server.on('error', (e: any) => { if (e?.code === 'EADDRINUSE') busy.push(p); });
        server.listen(p, '127.0.0.1');
        return server;
    });
    return { close: () => servers.forEach((s) => { try { s.close(); } catch { } }), busy };
}

/**
 * The services the status page watches, answering like their real selves would:
 * each its own pace, one of them slow. Without them every probe would fail on a
 * name that does not resolve, and the page would be photographed with a dozen
 * red rows.
 */
function startFakeServices(port: number): { close: () => void } {
    const pace: Record<string, number> = { nextcloud: 1150, plex: 210, jellyfin: 120, vaultwarden: 40, paperless: 65, 'home-assistant': 180, 'pi-hole': 18, 'uptime-kuma': 90, grafana: 75, proxmox: 55 };
    const server = createServer(async (req, res) => {
        const slug = (req.url || '/').split('/')[1] || '';
        await sleep((pace[slug] ?? 60) * (0.85 + Math.random() * 0.3));
        res.statusCode = 200;
        res.end('ok');
    });
    server.listen(port, '127.0.0.1');
    return { close: () => server.close() };
}

/**
 * AdGuard Home and MySpeed for the service widgets, answering with what the
 * adapters' own tests read: the replies captured from the real services, the
 * same files the Go tests and the demo are made from. MySpeed's tests are moved
 * so the newest finished a quarter of an hour ago, and filtered to the hours
 * asked, as MySpeed does. Buttons answer OK and change nothing.
 */
function startFakeServiceAPIs(): { close: () => void } {
    const data = (service: string, file: string) => readFileSync(join('internal/web/services', service, 'testdata', file), 'utf8');
    const reply = (res: import('node:http').ServerResponse, body: string | null) => {
        if (body === null) { res.statusCode = 404; res.end('not found'); return; }
        res.setHeader('Content-Type', 'application/json');
        res.end(body);
    };
    const adguardFiles: Record<string, string> = {
        '/control/status': 'status.json', '/control/stats': 'demo_stats.json', '/control/filtering/status': 'filtering_status.json',
        '/control/safebrowsing/status': 'safebrowsing_status.json', '/control/parental/status': 'parental_status.json',
        '/control/safesearch/status': 'safesearch_status.json',
    };
    const adguard = createServer((req, res) => {
        const path = (req.url || '/').split('?')[0];
        if (req.method !== 'GET') { res.end('OK'); return; }
        reply(res, adguardFiles[path] ? data('adguard', adguardFiles[path]) : null);
    });
    const tests = JSON.parse(data('myspeed', 'speedtests.json')) as { created: string }[];
    const newest = Math.max(...tests.map((t) => Date.parse(t.created)));
    const myspeed = createServer((req, res) => {
        const url = new URL(req.url || '/', 'http://x');
        if (req.method !== 'GET') { res.end('{"message":"ok"}'); return; }
        if (url.pathname === '/api/speedtests') {
            const shift = Date.now() - 15 * 60_000 - newest;
            const hours = Number(url.searchParams.get('hours')) || 168;
            reply(res, JSON.stringify(tests
                .filter((t) => newest - Date.parse(t.created) < hours * 3_600_000)
                .map((t) => ({ ...t, created: new Date(Date.parse(t.created) + shift).toISOString() }))));
            return;
        }
        const files: Record<string, string> = { '/api/config': 'config.json', '/api/speedtests/status': 'status.json', '/api/info/version': 'version.json' };
        reply(res, files[url.pathname] ? data('myspeed', files[url.pathname]) : null);
    });
    adguard.listen(ADGUARD_PORT, '127.0.0.1');
    myspeed.listen(MYSPEED_PORT, '127.0.0.1');
    return { close: () => { adguard.close(); myspeed.close(); } };
}

/**
 * Gives the throwaway instance the few things the starter board cannot have on
 * its own: services with a status indicator, a plausible day of uptime history
 * behind them, and the two widgets that only mean something with live data.
 *
 * The history is synthetic but shaped like real history — a couple of short
 * outages, latency that wanders — because a monitoring page whose chart is a
 * flat line teaches nothing.
 */
async function seedLiveData(dbPath: string, token: string, csrf: string) {
    const api = (path: string, body: unknown) => fetch(`${APP}api${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, Cookie: `session_token=${token}; csrf_token=${csrf}` },
        body: JSON.stringify(body),
    });

    // Two more accounts. The Users panel is where a household shares a board, and
    // photographed on a fresh install it says "No users here yet." — a picture of
    // an empty room, which explains nothing about what the panel is for.
    // They are given what an administrator would give them, so the list shows labels
    // and profiles rather than two identical rows.
    for (const [username, label, profile] of [['ana', 'Family', 'standard'], ['marco', 'Kitchen display', 'viewer']]) {
        // Creating an account asks for the administrator's own password, as the window does.
        const res = await api('/users', { username, password: 'Lastboard123!', admin_password: 'Lastboard123!', label, profile });
        if (!res.ok) throw new Error(`could not seed ${username}: ${res.status}`);
    }

    // 24/7 monitoring on, so the status page and the widget have something to say.
    await api('/monitor/settings', { mode: 'background', interval_sec: 300, fail_threshold: 2 });
    // Where its alerts go: three channels of different kinds, one of them off, so the list shows what it is for.
    await api('/monitor/channels', {
        channels: [
            { type: 'push', name: '', enabled: true },
            { type: 'ntfy', name: 'Family phone', url: 'https://ntfy.sh/my-topic', enabled: true, updates: true },
            { type: 'webhook', name: 'Home Assistant', url: 'https://ha.example.com/api/webhook/lastboard', enabled: false },
        ],
    });

    const db = new Database(dbPath);
    fillBoard(db);

    // Boards. Two things are being fixed here, and both were caught by reading
    // the database rather than the picture:
    //
    //  - The default board does not exist yet. The server creates it lazily, on
    //    the first GET /api/dashboards, which happens after this seed runs, so
    //    inserting the extra boards on their own left all 35 items orphaned.
    //  - When the server does create it, it names it 'Dashboard principal' —
    //    hardcoded Spanish, whatever language was chosen — which would be the
    //    only Spanish words in an English manual.
    //
    // So the default board is created here exactly as the server would, adopting
    // the orphans, and two more give the switcher something to switch between.
    db.run(`INSERT INTO dashboards (user_id, name, position, is_default) VALUES (1, 'Main dashboard', 0, 1)`);
    const main = db.query(`SELECT id FROM dashboards WHERE is_default = 1`).get() as { id: number };
    db.run(`UPDATE items SET dashboard_id = ? WHERE dashboard_id IS NULL AND user_id = 1`, [main.id]);
    for (const [i, name] of ['Media', 'Infrastructure'].entries()) {
        db.run(`INSERT INTO dashboards (user_id, name, position, is_default) VALUES (1, ?, ?, 0)`, [name, i + 1]);
    }

    // Everything a bookmark needs, written in ONE pass.
    //
    // It used to be two — the status dot, then the machine each service runs on
    // — and the second read the copy of the rows taken before the first, so it
    // wrote back content without the dot and un-monitored four of the six
    // services. The status page was photographed with two rows in it and the
    // failure looked like a product with nothing to show.
    const watched = ['Plex', 'Jellyfin', 'Nextcloud', 'Immich', 'Vaultwarden', 'Paperless', 'Home Assistant', 'Pi-hole', 'Uptime Kuma', 'Proxmox', 'Grafana'];
    const backing: Record<string, { kind: string; vmid: number }> = {
        Plex: { kind: 'lxc', vmid: 106 },
        Jellyfin: { kind: 'lxc', vmid: 100 },
        Nextcloud: { kind: 'lxc', vmid: 101 },
        Immich: { kind: 'qemu', vmid: 105 },
        Vaultwarden: { kind: 'lxc', vmid: 107 },
        Paperless: { kind: 'lxc', vmid: 104 },
        'Home Assistant': { kind: 'qemu', vmid: 102 },
        'Pi-hole': { kind: 'lxc', vmid: 103 },
        'Uptime Kuma': { kind: 'lxc', vmid: 108 },
    };
    const rows = db.query(`SELECT id, content FROM items WHERE type = 'bookmark'`).all() as { id: number; content: string }[];
    const monitored: number[] = [];
    const labelOf = new Map<number, string>();
    for (const row of rows) {
        const c = JSON.parse(row.content || '{}');
        let touched = false;
        if (watched.includes(c.label)) {
            c.statusCheck = true;
            c.statusPos = 'top-right';
            // Each is probed at a stand-in that answers; Immich is the one left
            // pointing at a port where nothing listens, so it is down for real.
            const slug = String(c.label).toLowerCase().replace(/\s+/g, '-');
            c.url = c.label === 'Immich' ? `http://127.0.0.1:${DEAD_PORT}/` : `http://127.0.0.1:${SERVICES_PORT}/${slug}`;
            monitored.push(row.id);
            labelOf.set(row.id, c.label);
            touched = true;
        }
        // Which bookmark each machine serves. Without it the Proxmox page draws
        // a grid of container names, which is what the Proxmox console already
        // does; with it the tiles wear the service's icon and the stopped one
        // says what it costs.
        if (backing[c.label]) {
            c.proxmox = { node: 'pve', ...backing[c.label] };
            touched = true;
        }
        if (touched) db.run(`UPDATE items SET content = ? WHERE id = ?`, [JSON.stringify(c), row.id]);
    }

    // Thirty days of checks, every five minutes: the status page reads a day, a
    // week and a month, and its outage list is only worth photographing if
    // there are outages in it. Each service has its own rough patches, written
    // as [steps ago it began, steps it lasted, what it answered] — 0 is no
    // answer at all, and a number is the code that came back. Immich is down
    // now: its last stretch has no end, which is what the page draws in red.
    const STEP = 5 * 60 * 1000, DAYS = 30;
    const patches: Record<string, [number, number, number][]> = {
        Nextcloud: [[78, 18, 0], [2330, 31, 503], [5260, 12, 0], [8030, 40, 503]],
        Plex: [[154, 4, 0], [4104, 6, 502]],
        Immich: [[8, 9, 0], [3040, 8, 0], [6512, 20, 502]],
        Paperless: [[1210, 9, 502], [7090, 11, 503]],
        Grafana: [[24, 3, 0]],
        'Home Assistant': [[5800, 7, 0]],
    };
    const now = Date.now();
    const insert = db.prepare(
        `INSERT INTO monitor_checks (item_id, checked_at, up, latency_ms, status_code) VALUES (?, ?, ?, ?, ?)`);
    db.run('BEGIN');
    monitored.forEach((itemId, index) => {
        const label = labelOf.get(itemId) || '';
        const base = 40 + index * 14 + (label === 'Nextcloud' ? 700 : 0);
        for (let i = DAYS * 288; i >= 0; i--) {
            const at = new Date(now - i * STEP);
            const patch = (patches[label] || []).find(([ago, len]) => i <= ago && i > ago - len);
            const latency = Math.round(base + Math.sin(i / 9) * base * 0.15 + Math.random() * base * 0.2);
            insert.run(itemId, at.toISOString().replace('T', ' ').slice(0, 19), patch ? 0 : 1, patch ? null : latency, patch ? patch[2] : 200);
        }
    });
    db.run('COMMIT');

    // The two widgets that need all of the above to be worth photographing.
    const dashboardId = (db.query(`SELECT dashboard_id FROM items WHERE dashboard_id IS NOT NULL LIMIT 1`).get() as any)?.dashboard_id ?? null;
    const addWidget = (x: number, y: number, w: number, h: number, content: unknown) =>
        db.run(`INSERT INTO items (user_id, type, x, y, w, h, content, dashboard_id) VALUES (1, 'widget', ?, ?, ?, ?, ?, ?)`,
            [x, y, w, h, JSON.stringify(content), dashboardId]);

    // Three tiles of one size share the fifth row — monitoring, Proxmox and
    // Docker, four columns each — so the board the manual leads with ends in a
    // full rectangle. The API tile sits under them, on a row the pictures of the
    // board stop above.
    addWidget(1, 5, 4, 2, { widgetId: 'monitor', items: [], refreshSec: 60, title: 'Service status' });

    // Proxmox, pointed at the stand-in. The token is nonsense and says so: it
    // is written into the picture of the settings screen, so it has to be a
    // value nobody could mistake for a real one.
    // A list since 1.8.0: one entry is one hypervisor.
    await api('/proxmox/settings', {
        hosts: [{
            name: 'Proxmox',
            url: `http://127.0.0.1:${PVE_PORT}`,
            token_id: 'lastboard@pve!lastboard',
            secret: '00000000-0000-0000-0000-000000000000',
            insecure: true,
            enabled: true,
        }, {
            name: 'Ceres',
            url: `http://127.0.0.1:${PVE_PORT_2}`,
            token_id: 'lastboard@pve!lastboard',
            secret: '00000000-0000-0000-0000-000000000000',
            insecure: true,
            enabled: true,
        }],
    });

    addWidget(5, 5, 4, 2, { widgetId: 'proxmox', refreshSec: 30, showNode: true, title: 'Hypervisors' });

    // The Docker widget and page, pointed at the two invented hosts. A third,
    // an agent with a token saved and switched off, is there for the photograph
    // of its form, with dots in the token box: switched off, it asks nothing of
    // an address that does not exist.
    const savedHosts = await api('/docker/settings', {
        hosts: [
            { name: 'Home server', type: 'tcp', url: `127.0.0.1:${DOCKER_PORT}`, enabled: true },
            { name: 'Cloud VPS', type: 'tcp', url: `127.0.0.1:${DOCKER_PORT_2}`, enabled: true },
            { name: 'NAS', type: 'agent', url: '192.168.1.30:2375', token: 'a-token-nobody-will-read', enabled: false },
        ],
    });
    if (!savedHosts.ok) throw new Error('could not save the Docker hosts: ' + savedHosts.status);
    addWidget(9, 5, 4, 2, { widgetId: 'docker', title: 'Containers' });
    // Warm the connections before anything is photographed: the first call to a
    // just-started service is slower than any shot waits.
    const listed = await (await fetch(`${APP}api/docker/settings`, {
        headers: { Cookie: `session_token=${token}; csrf_token=${csrf}` },
    })).json() as { hosts: { id: string; type: string }[] };
    for (const h of listed.hosts.filter((x) => x.type === 'tcp')) await api('/docker/containers', { host_id: h.id }).catch(() => { });
    addWidget(1, 8, 4, 2, {
        widgetId: 'api',
        // The latest release: a version and the size of its Linux download. It was
        // stars, forks and issues, which the forge no longer shows publicly, so the
        // screenshots counted something nobody could check.
        title: 'Latest release',
        url: 'https://git.codigosh.com/api/v1/repos/CodigoSH/Lastboard/releases/latest',
        method: 'GET',
        refreshSec: 300,
        // An object, not an array: the proxy decodes this into a string map and
        // an empty array makes it reject the whole request, which the widget
        // then draws as "Unreachable".
        headers: {},
        arrayPath: '',
        mappings: [
            { label: 'Version', path: 'tag_name' },
            { label: 'Linux amd64', path: 'assets[2].size', format: 'bytes' },
        ],
    });

    // The service widgets, on a row of their own under the API tile, large
    // enough that each shows everything it reads. AdGuard's credential is saved
    // as anyone saves it, so its settings show dots in the box.
    const adguard = addWidget(1, 10, 6, 3, {
        widgetId: 'service', service: 'adguard', title: 'AdGuard', icon: 'adguard-home',
        url: `http://127.0.0.1:${ADGUARD_PORT}`, values: {}, show: {},
    });
    addWidget(1, 13, 6, 3, {
        widgetId: 'service', service: 'myspeed', title: 'Internet', icon: 'myspeed',
        url: `http://127.0.0.1:${MYSPEED_PORT}`, values: {}, show: {},
    });
    const saved = await fetch(`${APP}api/widget/${adguard.lastInsertRowid}/secrets`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, Cookie: `session_token=${token}; csrf_token=${csrf}` },
        body: JSON.stringify({ set: { credentials: 'admin:a-password-nobody-will-read' }, url: `http://127.0.0.1:${ADGUARD_PORT}` }),
    });
    if (!saved.ok) throw new Error('could not save the AdGuard credential: ' + saved.status);
    db.close();
}

/**
 * Places a captured piece on the shared exhibit canvas.
 *
 * One shape for every exhibit (16:10), the piece centred at a size near its
 * real one, on the board's own background. Done with Python + Pillow rather
 * than in the browser because compositing after the fact keeps the capture
 * itself honest: what is photographed is the widget, untouched.
 */
function mountOnCanvas(file: string, dpr: number) {
    const script = `
import sys
from PIL import Image
src = Image.open(sys.argv[1]).convert('RGBA')
dpr = float(sys.argv[2])

CANVAS_CSS = (720, 450)          # what the docs column gives a figure
MAX_CSS    = 460                 # never wider than this on the canvas
GROWTH     = 1.28                # a touch larger than life, still believable
BG         = (17, 17, 18, 255)   # the board's own background

nat_css = src.width / dpr
target_css = min(MAX_CSS, nat_css * GROWTH, CANVAS_CSS[0] - 80)
scale = target_css / nat_css

out_px = (CANVAS_CSS[0] * 2, CANVAS_CSS[1] * 2)
piece_px = (max(1, round(src.width * scale * 2 / dpr)), max(1, round(src.height * scale * 2 / dpr)))
if piece_px[1] > out_px[1] - 80:                      # tall pieces fit by height
    k = (out_px[1] - 80) / piece_px[1]
    piece_px = (max(1, round(piece_px[0] * k)), max(1, round(piece_px[1] * k)))

piece = src.resize(piece_px, Image.LANCZOS)
canvas = Image.new('RGBA', out_px, BG)
canvas.paste(piece, ((out_px[0] - piece_px[0]) // 2, (out_px[1] - piece_px[1]) // 2), piece)
canvas.convert('RGB').save(sys.argv[1])
print(f'{out_px[0]}x{out_px[1]} (pieza {piece_px[0]}x{piece_px[1]})')
`;
    const r = spawnSync('python3', ['-c', script, file, String(dpr)], { encoding: 'utf8' });
    if (r.status !== 0) console.warn(`  ! canvas failed: ${(r.stderr || '').trim().split('\n').pop()}`);
    return (r.stdout || '').trim();
}

// ── Plumbing ────────────────────────────────────────────────────────────────
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let id = 0;
const pending = new Map<number, (v: any) => void>();
let ws: WebSocket;

function cdp(method: string, params: any = {}): Promise<any> {
    const myId = ++id;
    return new Promise((resolve) => {
        pending.set(myId, resolve);
        ws.send(JSON.stringify({ id: myId, method, params }));
    });
}

async function evaluate(expression: string) {
    const r = await cdp('Runtime.evaluate', {
        expression: `(async () => { const sleep = ms => new Promise(r => setTimeout(r, ms)); ${expression} })()`,
        awaitPromise: true,
        returnByValue: true,
    });
    if (r.result?.exceptionDetails) {
        throw new Error(r.result.exceptionDetails.exception?.description || 'evaluate failed');
    }
    return r.result?.result?.value;
}

/**
 * Waits until every image on the page has actually decoded.
 *
 * A fixed sleep is not enough: on a freshly created instance the bookmark
 * icons are still coming down from the CDN, and a screenshot taken too early
 * is a board of empty tiles — which is exactly what a dashboard must never
 * look like in its own documentation. Images live inside shadow roots, so the
 * walk has to cross them.
 */
async function waitForImages(timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const pending = await evaluate(`
            const walk = (root, out = []) => {
                root.querySelectorAll('img').forEach((i) => out.push(i));
                root.querySelectorAll('*').forEach((el) => { if (el.shadowRoot) walk(el.shadowRoot, out); });
                return out;
            };
            const imgs = walk(document);
            return imgs.filter((i) => !(i.complete && i.naturalWidth > 0)).length;`);
        if (pending === 0) return;
        await sleep(250);
    }
    console.warn('  ! some images never loaded — check the shot');
}

async function waitFor(url: string, tries = 40) {
    for (let i = 0; i < tries; i++) {
        try {
            const r = await fetch(url);
            if (r.ok || r.status === 303 || r.status === 404) return;
        } catch { /* not up yet */ }
        await sleep(250);
    }
    throw new Error(`timed out waiting for ${url}`);
}

async function main() {
    const only = process.argv.slice(2);
    const wanted = SHOTS.filter((s) => !only.length || only.some((p) => new RegExp('^' + p.replace(/\*/g, '.*') + '$').test(s.name)));

    const wantedShots = wanted;
    if (!wanted.length) {
        console.error('Nothing matched. Known shots:\n  ' + SHOTS.map((s) => s.name).join('\n  '));
        process.exit(1);
    }
    // Rebuild before photographing anything. The rig used to take whatever
    // binary happened to be lying around, and the binary embeds the frontend:
    // the set of 2026-09-15 was shot at 11:46 against a page that changed at
    // 16:52, so every Proxmox picture showed a design that no longer existed
    // and the script's tick appeared beside each one. A stale photograph is
    // worse than a missing one, because nobody doubts it.
    console.log('· building, so the pictures are of this commit');
    const built = spawnSync('make', ['build'], { stdio: 'inherit' });
    if (built.status !== 0) {
        console.error('make build failed — not shooting an old binary.');
        process.exit(1);
    }
    if (!existsSync(BIN)) {
        console.error(`${BIN} is missing — run \`make build\` first.`);
        process.exit(1);
    }

    rmSync(WORK, { recursive: true, force: true });
    mkdirSync(WORK, { recursive: true });

    const procs: ChildProcess[] = [];
    const closers: (() => void)[] = [];
    const stop = () => {
        procs.forEach((p) => { try { p.kill(); } catch { } });
        closers.forEach((c) => { try { c(); } catch { } });
    };
    process.on('exit', stop);
    // SIGTERM as well as SIGINT, because that is what kill and pkill send by
    // default and 'exit' does not fire for it. Killing a run used to leave its
    // instance holding PORT, and the next run then met a database that already
    // had an account: it died filling a Setup Wizard that was no longer there,
    // with a TypeError about a null field that looks nothing like its cause.
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
        process.on(sig, () => { stop(); process.exit(1); });
    }

    // 1. A throwaway instance, seeded with the starter board a new install gets.
    console.log('▶ starting a disposable instance…');
    // Under a host name of its own: the health widget says which machine it reads,
    // and the pictures must not carry the name of whoever takes them.
    procs.push(spawn('unshare', ['-U', '--map-current-user', '--uts', '--keep-caps', 'sh', '-c', `hostname homeserver && exec ${BIN}`], {
        env: { ...process.env, DB_FILE: join(WORK, 'shots.db'), PORT: String(PORT) },
        stdio: 'ignore', detached: false,
    }));
    if (wanted.some((s) => s.demo)) {
        procs.push(spawn(BIN, [], {
            env: { ...process.env, DB_FILE: join(WORK, 'demo.db'), PORT: String(DEMO_PORT), DEMO_ONLY: 'true' }, stdio: 'ignore',
        }));
        await waitFor(DEMO_APP);
    }
    await waitFor(APP);

    // Two of them, because the summary only exists with more than one, and it
    // is the screen this cycle was built around.
    const pve = startFakeProxmox(PVE_PORT, PVE_SINGLE);
    const pve2 = startFakeProxmox(PVE_PORT_2, PVE_CLUSTER);
    const dockerA = startFakeDocker(DOCKER_PORT, DOCKER_HOSTS[0]);
    const dockerB = startFakeDocker(DOCKER_PORT_2, DOCKER_HOSTS[1]);
    const services = startFakeServices(SERVICES_PORT);
    const serviceAPIs = startFakeServiceAPIs();
    const answerPorts = [
        // The first host only: it is the one the window opens on, and the second publishes ports that a
        // household's own services might really be listening on.
        ...DOCKER_HOSTS[0].containers.flatMap((c) => c.ports || []),
        ...[...PVE_SINGLE, ...PVE_CLUSTER].filter((r: any) => (r.type === 'lxc' || r.type === 'qemu') && r.status === 'running').map((r: any) => ANSWER_BASE + r.vmid),
    ].filter((port, i, all) => all.indexOf(port) === i);
    const answerers = startAnswerers(answerPorts);
    closers.push(() => { pve.close(); pve2.close(); dockerA.close(); dockerB.close(); services.close(); serviceAPIs.close(); answerers.close(); });
    await sleep(300);
    // Asking a real service on a published port would be touching what is not ours.
    if (answerers.busy.length && wantedShots.some((w) => w.name.endsWith('-add-services') || w.name === 'proxmox-add-machines')) {
        throw new Error(`these ports are in use by something real, and the window that adds services would probe them: ${answerers.busy.join(', ')}`);
    }

    // The browser comes up first: the Setup Wizard only exists until an account
    // is created, so anything photographing it has to run before that call.
    await startBrowser(procs);

    const preSetup = wanted.filter((s) => s.beforeSetup);
    for (const shot of preSetup) await capture(shot);

    await fetch(`${APP}api/setup`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'demo', password: 'Lastboard123!', language: LANG, theme: THEME, accent_color: ACCENT }),
    });
    const login = await fetch(`${APP}api/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'demo', password: 'Lastboard123!' }),
    });
    const cookies = Object.fromEntries(
        (login.headers.getSetCookie?.() || []).map((c) => {
            const [k, v] = c.split(';')[0].split('=');
            return [k, v];
        }),
    );
    if (!cookies.session_token) throw new Error('could not sign in to the shot instance');

    console.log('▶ seeding monitoring history and the data-backed widgets…');
    await seedLiveData(join(WORK, 'shots.db'), cookies.session_token, cookies.csrf_token);

    // 3. The shots that need an account.
    await setCookies(cookies);
    // One shot that throws must not take the rest of the run with it: the whole
    // point of a rig is that a full pass leaves a consistent set behind, and a
    // half-finished set is how mismatched images got published in the first
    // place. Failures are collected and reported at the end instead.
    const failed: string[] = [];
    for (const shot of wantedShots.filter((s) => !s.beforeSetup)) {
        try {
            await capture(shot);
        } catch (err) {
            failed.push(shot.name);
            console.warn(`  ! ${shot.name}: ${(err as Error).message}`);
        }
    }
    if (failed.length) console.warn(`\n✗ not taken: ${failed.join(', ')}`);
    // KEEP leaves the instance up to poke at; without the stand-in hypervisor
    // behind it the Proxmox page is just an error message, which is no use for
    // the very thing KEEP exists for.
    if (!process.env.KEEP) { pve.close(); pve2.close(); dockerA.close(); dockerB.close(); services.close(); serviceAPIs.close(); }
    await finish();
}

/** A browser with a clean profile, so no extension or leftover state paints
 *  itself into a screenshot. */
async function startBrowser(procs: ChildProcess[]) {
    console.log('▶ starting the browser…');
    procs.push(spawn('google-chrome', [
        '--headless=new', `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${join(WORK, 'profile')}`, '--no-first-run', '--hide-scrollbars',
        '--force-color-profile=srgb', '--disable-lcd-text',
        // The Setup Wizard runs before any account exists, so it follows the
        // browser's language rather than a stored preference. Left to this
        // machine's locale it came out in Spanish on an English-only site.
        `--lang=${LANG}-US`, 'about:blank',
    ], { stdio: 'ignore' }));
    await waitFor(`http://127.0.0.1:${CDP_PORT}/json/version`);

    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    ws = new WebSocket(list.find((t: any) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((r) => { ws.onopen = () => r(null); });
    ws.onmessage = (e) => {
        const m = JSON.parse(e.data as string);
        if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); }
    };

    await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Network.enable');
    await cdp('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp('Network.setExtraHTTPHeaders', { headers: { 'Accept-Language': `${LANG}-US,${LANG};q=0.9` } });
    // Entry animations would otherwise be caught halfway through, giving a
    // board of half-faded tiles.
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    mkdirSync(OUT_DIR, { recursive: true });
}

async function setCookies(cookies: Record<string, string>) {
    for (const [name, value] of Object.entries(cookies)) {
        await cdp('Network.setCookie', { name, value, domain: 'localhost', path: '/' });
    }
}

async function finish() {
    if (process.env.KEEP) {
        console.log(`\nInstance left running on ${APP} (user demo / Lastboard123!). Ctrl-C to stop.`);
        await new Promise(() => { });
    }
    console.log('\n✨ done');
    process.exit(0);
}

/**
 * Waits until no tile is still drawing a placeholder.
 *
 * Fixed waits are not enough and were never going to be: the same shot came out
 * fine on its own and as a skeleton inside a full run, because the close-ups
 * render at four times the scale and everything is slower. This polls for the
 * two things a waiting widget shows — the Docker skeleton rows and the
 * "loading" state the others use — and gives up loudly rather than quietly
 * photographing a half-drawn board.
 */
async function waitForWidgetContent(timeoutMs = 15000) {
    const started = Date.now();
    let clean = 0;
    while (Date.now() - started < timeoutMs) {
        const waiting = await evaluate(`
            const grid = document.querySelector('bookmark-grid');
            if (!grid) return 0;
            let n = 0;
            for (const card of grid.shadowRoot.querySelectorAll('.bookmark-grid__card')) {
                for (const el of card.querySelectorAll('*')) {
                    const r = el.shadowRoot;
                    if (!r) continue;
                    if (r.querySelector('.skeleton-row')) n++;
                    else if (/${'Just a sec|Loading|Cargando'}/.test(r.textContent || '')) n++;
                }
            }
            return n;`);
        // Two clean readings, not one. A single look can land in the gap between
        // a tile mounting and its first request starting, which is how the
        // monitoring close-up was published showing "Just a sec…" while the run
        // reported it fine.
        if (!waiting) {
            clean++;
            if (clean >= 2) return;
        } else {
            clean = 0;
        }
        await sleep(600);
    }
    console.warn('  ! a widget was still loading after 15s — check the shot');
}

/**
 * Presses any widget's retry button once and waits for the second attempt.
 * Returns how many it found, so a run that keeps failing is visible in the log
 * rather than quietly producing pictures of error states.
 */
async function settleWidgets() {
    const clicked = await evaluate(`
        const grid = document.querySelector('bookmark-grid');
        if (!grid) return 0;
        let n = 0;
        for (const card of grid.shadowRoot.querySelectorAll('.bookmark-grid__card')) {
            for (const el of card.querySelectorAll('*')) {
                const btn = el.shadowRoot?.getElementById?.('retry-btn');
                if (btn) { btn.click(); n++; }
            }
        }
        return n;`);
    if (clicked) {
        console.log(`    (${clicked} widget${clicked > 1 ? 's' : ''} retried)`);
        await sleep(2500);
    }
}

/** Takes one shot: sets the viewport, reaches the state, frames and writes it. */
/** Applies a shot's `dress` to the instance and returns what puts the widget back. */
function dress(d: NonNullable<Shot['dress']>): () => void {
    const db = new Database(join(WORK, 'shots.db'));
    const row = db.query(`SELECT id, x, y, w, h, content FROM items
        WHERE type = 'widget' AND json_extract(content, '$.widgetId') = ? ORDER BY id LIMIT 1`).get(d.widget) as
        { id: number; x: number; y: number; w: number; h: number; content: string } | null;
    if (!row) { db.close(); throw new Error(`no ${d.widget} widget to dress`); }
    const content = JSON.parse(row.content);
    if (d.look) content.look = d.look;
    // Under everything on the board, wherever that ends today: a row another tile holds would draw both.
    const { below } = db.query('SELECT MAX(y + h) AS below FROM items WHERE dashboard_id = (SELECT dashboard_id FROM items WHERE id = ?)').get(row.id) as { below: number };
    db.run('UPDATE items SET x = 1, y = ?, w = ?, h = ?, content = ? WHERE id = ?', [below, d.w, d.h, JSON.stringify(content), row.id]);
    db.close();
    return () => {
        const back = new Database(join(WORK, 'shots.db'));
        back.run('UPDATE items SET x = ?, y = ?, w = ?, h = ?, content = ? WHERE id = ?', [row.x, row.y, row.w, row.h, row.content, row.id]);
        back.close();
    };
}

/** Leaves the demo's first board with these tiles alone. The demo keeps it in the browser, so it is put there. */
async function fillDemo(tiles: DemoTile[]) {
    await cdp('Page.navigate', { url: DEMO_APP });
    await sleep(1200);
    const items = tiles.map(({ at: [x, y, w, h], service, icon, title, url, values, show }, i) => ({
        id: 9000 + i, dashboard_id: 1, type: 'widget', x, y, w, h,
        content: JSON.stringify({ widgetId: 'service', service, icon: icon ?? service, title, url, values: values ?? {}, show: show ?? {} }),
    }));
    await evaluate(`
        const key = (what) => {
            const found = Object.keys(localStorage).find((k) => k.startsWith('lastboard_demo_' + what + '_'));
            if (!found) throw new Error('the demo keeps no ' + what + ' in the browser');
            return found;
        };
        const user = JSON.parse(localStorage.getItem(key('user')));
        user.accent_color = user.preferences.accent_color = '${ACCENT}';
        localStorage.setItem(key('user'), JSON.stringify(user));
        localStorage.setItem(key('items'), ${JSON.stringify(JSON.stringify(items))});`);
}

async function capture(shot: Shot) {
    const undress = shot.dress ? dress(shot.dress) : undefined;
    try {
        const w = shot.w ?? 1600, h = shot.h ?? 900;
        const dpr = shot.dpr ?? DPR;
        // `?? 0` here, not `?? 1600`, quietly put every shot that does not name a
        // width — all the close-ups — into mobile emulation with a coarse
        // pointer, which is the layout the board switches on.
        const phone = (shot.w ?? 1600) < 600;
        await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: phone });
        // The board switches to its touch layout on `pointer: coarse`, not on
        // width. Without touch emulation a narrow window just squeezes the
        // desktop grid, and the "mobile" screenshot came out as overlapping
        // tiles with the labels clipped.
        await cdp('Emulation.setTouchEmulationEnabled', { enabled: phone, maxTouchPoints: phone ? 5 : 0 });
        await cdp('Emulation.setEmitTouchEventsForMouse', { enabled: phone, configuration: phone ? 'mobile' : 'desktop' });
        if (shot.demo) await fillDemo(shot.demo);
        await cdp('Page.navigate', { url: shot.demo ? DEMO_APP : APP });
        await sleep(1200);
        await waitForImages();
        // A widget that failed to reach its service draws a retry button. That is
        // the honest state of a real board, but photographing it teaches nothing
        // — and it happened to the main board shot, where the Docker tile was
        // caught before its first request came back. Any retry on screen is
        // pressed once and given time, exactly as a person would.
        await settleWidgets();
        await waitForWidgetContent();
        if (shot.act) await evaluate(shot.act);
        // Whatever the action opened may bring its own images with it.
        await waitForImages(6000);
        await sleep(shot.wait ?? 400);

        // A full-page shot whose height the page itself decides: the board
        // grows a row whenever a widget is added, and a number written here
        // goes stale the next time that happens.
        if (shot.fitHeight) {
            const bottom = Number(await evaluate('return window.__gridBottom || 0;'));
            if (bottom > 0 && Math.abs(bottom - h) > 8) {
                await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: bottom, deviceScaleFactor: dpr, mobile: phone });
                await sleep(600);
                await waitForImages(4000);
            }
        }

        let clip;
        if (shot.clip) {
            const pad = shot.pad ?? PAD;
            const r = await evaluate(`const el = ${shot.clip}; const b = el.getBoundingClientRect();
                return { x: Math.max(0, b.left - ${pad}), y: Math.max(0, b.top - ${pad}),
                         width: b.width + ${pad} * 2, height: b.height + ${pad} * 2 };`);
            // scale 1, not DPR: the device pixel ratio already renders at 2x and
            // the two multiply, which is how the settings shots first came out
            // at 3960px wide instead of 1976.
            clip = { ...r, scale: 1 };
        }

        if (clip && (!clip.width || !clip.height)) {
            console.warn(`  ! ${shot.name}: nothing to frame — skipped`);
            return;
        }
        // captureBeyondViewport re-renders the page against a different surface,
        // and a widget that re-renders goes back to its loading state — which is
        // how the monitoring close-up kept coming out as "Just a sec…" while a
        // probe taken a moment earlier confirmed the tile was fully drawn. It is
        // only needed when the clip runs past the window, so it is asked for
        // only then.
        const beyond = !!clip && (clip.y + clip.height > h || clip.x + clip.width > w);
        const png = await cdp('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}), captureBeyondViewport: beyond });
        if (!png.result?.data) {
            console.warn(`  ! ${shot.name}: the browser refused the capture — skipped`);
            return;
        }
        const file = join(OUT_DIR, `${shot.name}.png`);
        await Bun.write(file, Buffer.from(png.result.data, 'base64'));
        if (shot.exhibit) mountOnCanvas(file, dpr);
        const size = spawnSync('python3', ['-c',
            `import struct;d=open('${file}','rb').read(33);w,h=struct.unpack('>II',d[16:24]);print(f'{w}x{h}')`]).stdout.toString().trim();
        console.log(`  ✓ ${shot.name.padEnd(22)} ${size}`);
    } finally {
        undress?.();
    }
}

main().catch((err) => { console.error('✗', err.message); process.exit(1); });
