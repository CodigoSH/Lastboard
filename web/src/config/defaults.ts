import { Dashboard, GridItem, User } from '../types';
import { LOOK_PRESETS, NOTE_PRESETS, PLAIN_LOOK, writeLook, type Look } from '../services/widgetLook';

/**
 * What the demo (DEMO_ONLY, kept in the visitor's browser) is made of: several dashboards, each full and each
 * about something else. Real installs and new accounts do not get this: their one starter board is deliberately
 * smaller, and lives in internal/web/api/helpers.go (SeedDefaultItems).
 */

export const DEFAULT_USER: User = {
    id: 999,
    username: 'Demo User',
    initials: 'DU',
    role: 'admin',
    avatar_url: '',
    accent_color: 'orange',
    language: 'en',
    theme: 'dark',
    grid_columns: 12,
    project_name: 'Lastboard',
    beta_updates: false,
    preferences: {
        accent_color: 'orange',
        language: 'en',
        theme: 'dark',
        grid_columns: 12,
        project_name: 'Lastboard',
        beta_updates: false
    }
};

export const DEFAULT_DASHBOARDS: Dashboard[] = [
    { id: 1, name: 'Home', position: 0, is_default: true, created_at: '' },
    { id: 2, name: 'Servers', position: 1, is_default: false, created_at: '' },
    { id: 3, name: 'Network', position: 2, is_default: false, created_at: '' },
    { id: 4, name: 'Media', position: 3, is_default: false, created_at: '' },
    { id: 5, name: 'Styles', position: 4, is_default: false, created_at: '' }
];

// ── Content helpers ──────────────────────────────────────────────────────────

const ICON = (name: string) =>
    `https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/webp/${name}.webp`;

const WELCOME_MD = `# Welcome to the Lastboard demo 👋

A **live, interactive** dashboard — drag tiles around, add bookmarks and widgets, switch the theme, everything works. Your changes are saved in this browser and **reset every hour**.

More dashboards in the top bar: **Servers**, **Network**, **Media** and **Styles**. Or [install your own →](https://codigosh.com/docs/lastboard/getting-started/installation/).`;

const NOTEPAD_HOME =
    '<div><b>Quick notes</b> ✍️</div><div><br></div>' +
    '<div>• Open edit mode from the top bar</div>' +
    '<div>• Drag any tile to rearrange it</div>' +
    '<div>• Add your own bookmarks &amp; widgets</div>';

// ── Item builders ────────────────────────────────────────────────────────────

let _id = 0;
const items: GridItem[] = [];

const widget = (dash: number, x: number, y: number, w: number, h: number, content: object) => {
    items.push({ id: ++_id, dashboard_id: dash, type: 'widget', x, y, w, h, content: JSON.stringify(content) });
};

const section = (dash: number, x: number, y: number, w: number, h: number, title: string): number => {
    const sid = ++_id;
    items.push({ id: sid, dashboard_id: dash, type: 'section', x, y, w, h, content: JSON.stringify({ title }) });
    return sid;
};

const bookmark = (
    dash: number, parent: number, x: number, y: number,
    name: string, label: string, url: string, extra: Record<string, unknown> = {}
) => {
    items.push({
        id: ++_id, parent_id: parent, dashboard_id: dash, type: 'bookmark', x, y, w: 1, h: 1,
        content: JSON.stringify({ label, url, icon: ICON(name), iconName: name, openInNewTab: true, ...extra })
    });
};

/** The content of one of the one-click styles, with anything else chosen on top of it. */
const styled = (preset: string, more: Partial<Look> = {}): Record<string, unknown> => {
    const content: Record<string, unknown> = {};
    writeLook(content, { ...PLAIN_LOOK, ...LOOK_PRESETS[preset], ...NOTE_PRESETS[preset], ...more });
    return content;
};

/** Standalone bookmark placed directly on the grid (no section). */
const fav = (dash: number, x: number, y: number, name: string, label: string, url: string) => {
    items.push({
        id: ++_id, dashboard_id: dash, type: 'bookmark', x, y, w: 1, h: 1,
        content: JSON.stringify({ label, url, icon: ICON(name), iconName: name, openInNewTab: true })
    });
};

// ── Dashboard 1: Home ────────────────────────────────────────────────────────
// Widgets at their real sizes; a couple of curated sections plus a few loose
// bookmarks, and the house itself under them.

widget(1, 1, 1, 4, 2, { widgetId: 'markdown', text: WELCOME_MD });
widget(1, 5, 1, 3, 2, { widgetId: 'weather', city: 'Madrid', latitude: 40.4168, longitude: -3.7038, showForecast: true, forecastDays: 6 });
widget(1, 8, 1, 2, 2, { widgetId: 'notepad', text: NOTEPAD_HOME });
widget(1, 10, 1, 2, 1, { widgetId: 'clock', city: 'Madrid', timezone: 'Europe/Madrid', hour12: false, showDate: true, showSeconds: true, showCity: true });
widget(1, 10, 2, 3, 1, { widgetId: 'telemetry', interval: 5000 });
fav(1, 12, 1, 'github', 'GitHub', 'https://github.com');

/* Several of these say which machine serves them. It is what makes the Proxmox
   page worth opening in the demo: plex is deliberately the stopped one, so the
   page can be seen doing the thing only it can do — naming the service that
   went down with its container.
   Only here: a real install's seed (internal/web/api/helpers.go) must not
   invent a hypervisor its owner may not have. */
const media = section(1, 1, 3, 3, 2, 'Media');
bookmark(1, media, 1, 1, 'plex', 'Plex', 'https://plex.tv', { statusCheck: true, statusPos: 'top-right', proxmox: { node: 'pve', kind: 'lxc', vmid: 106 } });
bookmark(1, media, 2, 1, 'jellyfin', 'Jellyfin', 'https://jellyfin.org', { statusCheck: true, statusPos: 'top-right', proxmox: { node: 'pve', kind: 'lxc', vmid: 100 } });
bookmark(1, media, 3, 1, 'sonarr', 'Sonarr', 'https://sonarr.tv');
bookmark(1, media, 1, 2, 'radarr', 'Radarr', 'https://radarr.video');
bookmark(1, media, 2, 2, 'prowlarr', 'Prowlarr', 'https://prowlarr.com', { visibleTouch: false });
bookmark(1, media, 3, 2, 'overseerr', 'Overseerr', 'https://overseerr.dev');

const apps = section(1, 4, 3, 4, 2, 'Self-Hosted Apps');
bookmark(1, apps, 1, 1, 'nextcloud', 'Nextcloud', 'https://nextcloud.com', { statusCheck: true, statusPos: 'top-right', proxmox: { node: 'pve', kind: 'lxc', vmid: 101 } });
bookmark(1, apps, 2, 1, 'immich', 'Immich', 'https://immich.app', { proxmox: { node: 'pve', kind: 'qemu', vmid: 105 } });
bookmark(1, apps, 3, 1, 'vaultwarden', 'Vaultwarden', 'https://github.com/dani-garcia/vaultwarden', { proxmox: { node: 'pve', kind: 'lxc', vmid: 107 } });
bookmark(1, apps, 4, 1, 'open-webui', 'Open WebUI', 'https://openwebui.com');
bookmark(1, apps, 1, 2, 'paperless-ngx', 'Paperless', 'https://docs.paperless-ngx.com', { visibleTouch: false, proxmox: { node: 'pve', kind: 'lxc', vmid: 108 } });
bookmark(1, apps, 2, 2, 'audiobookshelf', 'Audiobookshelf', 'https://www.audiobookshelf.org');
bookmark(1, apps, 3, 2, 'linkwarden', 'Linkwarden', 'https://linkwarden.app');
bookmark(1, apps, 4, 2, 'freshrss', 'FreshRSS', 'https://freshrss.org');

const devHome = section(1, 8, 3, 3, 2, 'Dev');
bookmark(1, devHome, 1, 1, 'gitea', 'Gitea', 'https://gitea.io');
bookmark(1, devHome, 2, 1, 'forgejo', 'Forgejo', 'https://forgejo.org', { proxmox: { node: 'pve', kind: 'lxc', vmid: 104 } });
bookmark(1, devHome, 3, 1, 'code-server', 'Code', 'https://coder.com');
bookmark(1, devHome, 1, 2, 'portainer', 'Portainer', 'https://www.portainer.io');
bookmark(1, devHome, 2, 2, 'grafana', 'Grafana', 'https://grafana.com');
bookmark(1, devHome, 3, 2, 'uptime-kuma', 'Uptime Kuma', 'https://github.com/louislam/uptime-kuma', { statusCheck: true, statusPos: 'top-right', proxmox: { node: 'pve', kind: 'lxc', vmid: 109 } });

// Standalone favourites (bookmarks outside any section)
fav(1, 11, 3, 'google', 'Google', 'https://google.com');
fav(1, 12, 3, 'youtube', 'YouTube', 'https://youtube.com');
fav(1, 11, 4, 'gmail', 'Gmail', 'https://mail.google.com');
fav(1, 12, 4, 'cloudflare', 'Cloudflare', 'https://dash.cloudflare.com');

// The house those bookmarks live in, three ways: at a glance, room by room, and its temperatures since yesterday.
const house = { widgetId: 'service', service: 'homeassistant', icon: 'home-assistant', url: 'http://192.168.1.8:8123', show: {} };
widget(1, 1, 5, 4, 3, { ...house, title: 'Home', values: {} });
widget(1, 5, 5, 4, 3, { ...house, title: 'Rooms', show: { controls: true }, values: { view: 'rooms', entities: JSON.stringify({ order: ['scene.movie', 'light.living', 'sensor.living_t', 'light.kitchen', 'switch.coffee', 'binary_sensor.kitchen_window', 'light.bed', 'binary_sensor.bed_window', 'binary_sensor.front', 'light.hall'] }) } });
widget(1, 9, 5, 4, 3, { ...house, title: 'Temperatures', values: { view: 'chart' } });

// ── Dashboard 2: Servers ─────────────────────────────────────────────────────
// What runs: containers, the hypervisor under them, their health. Five full rows.

// Docker carries a title of its own and a hand-written address for a container
// that publishes no port — the two things its config screen is for.
widget(2, 1, 1, 5, 3, {
    widgetId: 'docker',
    title: 'Server room',
    refreshSec: 60,
    containerConfig: {
        'demo-red': { url: 'http://redis-commander.home:8081' },
    },
});

const infra = section(2, 6, 1, 4, 2, 'Infrastructure');
bookmark(2, infra, 1, 1, 'proxmox', 'Proxmox', 'https://www.proxmox.com', { statusCheck: true, statusPos: 'top-right' });
bookmark(2, infra, 2, 1, 'portainer', 'Portainer', 'https://www.portainer.io');
bookmark(2, infra, 3, 1, 'traefik', 'Traefik', 'https://traefik.io');
bookmark(2, infra, 4, 1, 'nginx-proxy-manager', 'Nginx PM', 'https://nginxproxymanager.com');
bookmark(2, infra, 1, 2, 'home-assistant', 'Home Assistant', 'https://www.home-assistant.io', { proxmox: { node: 'pve', kind: 'qemu', vmid: 102 } });
bookmark(2, infra, 2, 2, 'gitea', 'Gitea', 'https://gitea.io');
bookmark(2, infra, 3, 2, 'forgejo', 'Forgejo', 'https://forgejo.org');
bookmark(2, infra, 4, 2, 'code-server', 'Code', 'https://coder.com');

const monitoring = section(2, 10, 1, 3, 2, 'Monitoring');
bookmark(2, monitoring, 1, 1, 'grafana', 'Grafana', 'https://grafana.com', { statusCheck: true, statusPos: 'top-right' });
bookmark(2, monitoring, 2, 1, 'prometheus', 'Prometheus', 'https://prometheus.io');
bookmark(2, monitoring, 3, 1, 'uptime-kuma', 'Uptime Kuma', 'https://github.com/louislam/uptime-kuma', { proxmox: { node: 'pve', kind: 'lxc', vmid: 109 } });
bookmark(2, monitoring, 1, 2, 'netdata', 'Netdata', 'https://netdata.cloud');
bookmark(2, monitoring, 2, 2, 'glances', 'Glances', 'https://nicolargo.github.io/glances');
bookmark(2, monitoring, 3, 2, 'dozzle', 'Dozzle', 'https://dozzle.dev');

// The hypervisor, under the things it runs. It sits beside the Docker widget
// on purpose: one lists containers, the other lists the machines those
// containers live in — and only this one can say the node is short of memory.
widget(2, 6, 3, 4, 3, { widgetId: 'proxmox', title: 'Hypervisor', refreshSec: 30, showNode: true });
widget(2, 10, 3, 3, 2, { widgetId: 'telemetry', title: 'Host', interval: 5000 });
widget(2, 10, 5, 3, 1, { widgetId: 'clock', timezone: 'UTC', hour12: false, showDate: true, showSeconds: false, showCity: true, city: 'UTC' });

// Monitoring is wide enough (5 columns) to land past the 300px container query,
// where the heartbeat sits on the same line as the name.
widget(2, 1, 4, 5, 2, { widgetId: 'monitor', title: 'Service status', refreshSec: 60, items: [] });

// The backups of those machines, twice: how they stand, and one by one.
widget(2, 1, 6, 6, 2, { widgetId: 'service', service: 'pbs', title: 'Backups', icon: 'proxmox-backup-server', url: 'https://192.168.1.5:8007', values: {}, show: {} });
widget(2, 7, 6, 6, 2, { widgetId: 'service', service: 'pbs', title: 'Backed up machines', icon: 'proxmox-backup-server', url: 'https://192.168.1.5:8007', values: { view: 'machines' }, show: {} });

// ── Dashboard 3: Network ─────────────────────────────────────────────────────
// Services that have a widget of their own, read and controlled from the
// board (pausing, the switches and a test run work for as long as the visit
// lasts, see demoServices), and the network around them.
widget(3, 1, 1, 6, 2, {
    widgetId: 'service',
    service: 'adguard',
    title: 'AdGuard',
    icon: 'adguard-home',
    url: 'http://192.168.1.2:3000',
    values: {},
    show: {},
});
widget(3, 7, 1, 6, 2, {
    widgetId: 'service',
    service: 'myspeed',
    title: 'Internet',
    icon: 'myspeed',
    url: 'http://192.168.1.2:5216',
    values: {},
    show: {},
});

const network = section(3, 1, 3, 5, 2, 'Network');
bookmark(3, network, 1, 1, 'pi-hole', 'Pi-hole', 'https://pi-hole.net', { statusCheck: true, statusPos: 'top-right', proxmox: { node: 'pve', kind: 'lxc', vmid: 103 } });
bookmark(3, network, 2, 1, 'adguard-home', 'AdGuard', 'https://adguard.com');
bookmark(3, network, 3, 1, 'unifi', 'UniFi', 'https://ui.com');
bookmark(3, network, 4, 1, 'opnsense', 'OPNsense', 'https://opnsense.org', { statusCheck: true, statusPos: 'top-right' });
bookmark(3, network, 5, 1, 'traefik', 'Traefik', 'https://traefik.io');
bookmark(3, network, 1, 2, 'wireguard', 'WireGuard', 'https://www.wireguard.com');
bookmark(3, network, 2, 2, 'tailscale', 'Tailscale', 'https://tailscale.com');
bookmark(3, network, 3, 2, 'cloudflare', 'Cloudflare', 'https://dash.cloudflare.com');
bookmark(3, network, 4, 2, 'nginx-proxy-manager', 'Nginx PM', 'https://nginxproxymanager.com');
bookmark(3, network, 5, 2, 'uptime-kuma', 'Uptime Kuma', 'https://github.com/louislam/uptime-kuma');

// Another machine, read over the network: its traffic, drawn.
widget(3, 6, 3, 4, 2, { widgetId: 'telemetry', title: 'NAS', interval: 5000, source: 'glances', url: 'http://192.168.1.30:61208', look: { view: 'net' } });
widget(3, 10, 3, 3, 2, {
    widgetId: 'notepad',
    text: '<div><b>Addresses</b></div><div>• Router — 192.168.1.1</div><div>• DNS — 192.168.1.2</div><div>• NAS — 192.168.1.30</div><div>• Printer — 192.168.1.40</div>',
    ...styled('plain', { view: 'lined' }),
});

// A second DNS server: what it blocks, and how its lists and the server itself are.
const pihole = { widgetId: 'service', service: 'pihole', icon: 'pi-hole', url: 'http://192.168.1.3', show: {} };
widget(3, 1, 5, 6, 3, { ...pihole, title: 'Pi-hole', values: {} });
widget(3, 7, 5, 6, 3, { ...pihole, title: 'Lists and server', values: { view: 'server' } });

// ── Dashboard 4: Media ───────────────────────────────────────────────────────
const streaming = section(4, 1, 1, 4, 2, 'Streaming');
bookmark(4, streaming, 1, 1, 'plex', 'Plex', 'https://plex.tv');
bookmark(4, streaming, 2, 1, 'jellyfin', 'Jellyfin', 'https://jellyfin.org');
bookmark(4, streaming, 3, 1, 'emby', 'Emby', 'https://emby.media', { statusCheck: true, statusPos: 'top-right' });
bookmark(4, streaming, 4, 1, 'navidrome', 'Navidrome', 'https://www.navidrome.org', { statusCheck: true, statusPos: 'top-right' });
bookmark(4, streaming, 1, 2, 'audiobookshelf', 'Audiobookshelf', 'https://www.audiobookshelf.org');
bookmark(4, streaming, 2, 2, 'overseerr', 'Overseerr', 'https://overseerr.dev');
bookmark(4, streaming, 3, 2, 'jellyseerr', 'Jellyseerr', 'https://github.com/fallenbagel/jellyseerr');
bookmark(4, streaming, 4, 2, 'tautulli', 'Tautulli', 'https://tautulli.com');

const downloads = section(4, 5, 1, 4, 2, 'Downloads');
bookmark(4, downloads, 1, 1, 'sonarr', 'Sonarr', 'https://sonarr.tv');
bookmark(4, downloads, 2, 1, 'radarr', 'Radarr', 'https://radarr.video');
bookmark(4, downloads, 3, 1, 'lidarr', 'Lidarr', 'https://lidarr.audio');
bookmark(4, downloads, 4, 1, 'prowlarr', 'Prowlarr', 'https://prowlarr.com');
bookmark(4, downloads, 1, 2, 'bazarr', 'Bazarr', 'https://www.bazarr.media');
bookmark(4, downloads, 2, 2, 'qbittorrent', 'qBittorrent', 'https://www.qbittorrent.org');
bookmark(4, downloads, 3, 2, 'sabnzbd', 'SABnzbd', 'https://sabnzbd.org');
bookmark(4, downloads, 4, 2, 'transmission', 'Transmission', 'https://transmissionbt.com');

// What those download, what is coming and what went wrong.
const series = { widgetId: 'service', service: 'sonarr', icon: 'sonarr', url: 'http://192.168.1.7:8989', show: {} };
const films = { widgetId: 'service', service: 'radarr', icon: 'radarr', url: 'http://192.168.1.7:7878', show: {} };
widget(4, 9, 1, 4, 2, { ...series, title: 'Downloads', values: { view: 'queue' } });

const shelves = section(4, 1, 3, 3, 2, 'Photos & books');
bookmark(4, shelves, 1, 1, 'immich', 'Immich', 'https://immich.app');
bookmark(4, shelves, 2, 1, 'calibre-web', 'Calibre-Web', 'https://github.com/janeczku/calibre-web');
bookmark(4, shelves, 3, 1, 'kavita', 'Kavita', 'https://www.kavitareader.com');
bookmark(4, shelves, 1, 2, 'paperless-ngx', 'Paperless', 'https://docs.paperless-ngx.com');
bookmark(4, shelves, 2, 2, 'freshrss', 'FreshRSS', 'https://freshrss.org');
bookmark(4, shelves, 3, 2, 'linkwarden', 'Linkwarden', 'https://linkwarden.app');

widget(4, 4, 3, 3, 2, {
    widgetId: 'api', preset: '', title: 'Library', url: 'http://10.0.0.8:8096/api/library', method: 'GET', headers: {},
    viewMode: 'metric', refreshSec: 300,
    mappings: [{ label: 'Movies', path: 'movies' }, { label: 'Series', path: 'series' }, { label: 'Episodes', path: 'episodes' }],
});
// The media server of those bookmarks: its latest covers, who is watching, and how much there is.
widget(4, 7, 3, 6, 2, { widgetId: 'service', service: 'jellyfin', title: 'Recently added', icon: 'jellyfin', url: 'http://192.168.1.7:8096', values: { view: 'recent' }, show: {} });
widget(4, 1, 5, 6, 2, { widgetId: 'service', service: 'jellyfin', title: 'Now playing', icon: 'jellyfin', url: 'http://192.168.1.7:8096', values: { view: 'playing' }, show: {} });
widget(4, 7, 5, 3, 2, { widgetId: 'service', service: 'jellyfin', title: 'Jellyfin', icon: 'jellyfin', url: 'http://192.168.1.7:8096', values: {}, show: {} });
widget(4, 10, 5, 3, 2, {
    widgetId: 'clock', title: 'New Year', timezone: 'Europe/Madrid', city: 'Madrid', hour12: false,
    countdown: { at: '2026-01-01T00:00', yearly: true }, look: { view: 'countdown' },
});

// The photo library: its latest photos, this day in other years, and how much there is.
const photos = { widgetId: 'service', service: 'immich', icon: 'immich', url: 'http://192.168.1.9:2283', show: {} };
widget(4, 1, 7, 6, 2, { ...photos, title: 'Latest photos', values: { view: 'photos' } });
widget(4, 7, 7, 3, 2, { ...photos, title: 'On this day', values: { view: 'photos', which: 'today' } });
widget(4, 10, 7, 3, 2, { ...photos, title: 'Immich', values: {} });
widget(4, 1, 9, 4, 2, { ...series, title: 'This week', values: { view: 'next' } });
widget(4, 5, 9, 5, 2, { ...films, title: 'Coming movies', values: { view: 'covers' } });
widget(4, 10, 9, 3, 2, { ...films, title: 'Radarr', values: {} });

// What brings them in: how fast, what is being shared, and the buttons that slow it down.
const torrents = { widgetId: 'service', service: 'qbittorrent', icon: 'qbittorrent', url: 'http://192.168.1.7:8080', show: {} };
widget(4, 1, 11, 4, 3, { ...torrents, title: 'qBittorrent', values: {} });
widget(4, 5, 11, 5, 3, { ...torrents, title: 'Torrents', values: { view: 'downloads' } });
widget(4, 10, 11, 3, 3, { ...torrents, title: 'Sharing', values: { view: 'sharing' } });

// ── Dashboard 5: Styles ──────────────────────────────────────────────────────
// The same widgets drawn other ways, so that Personalize is seen before it is found.
widget(5, 1, 1, 2, 2, { widgetId: 'clock', city: 'Madrid', timezone: 'Europe/Madrid', showSeconds: true, showDate: true, showCity: true, ...styled('tinted', { view: 'analog' }) });
widget(5, 3, 1, 3, 2, {
    widgetId: 'clock', city: 'Madrid', timezone: 'Europe/Madrid', hour12: false, showCity: true,
    zones: [
        { city: 'New York', timezone: 'America/New_York', latitude: 40.7128, longitude: -74.006 },
        { city: 'Tokyo', timezone: 'Asia/Tokyo', latitude: 35.6762, longitude: 139.6503 },
    ],
    ...styled('line', { view: 'world' }),
});
widget(5, 6, 1, 3, 2, { widgetId: 'weather', city: 'London', latitude: 51.5072, longitude: -0.1276, showForecast: true, forecastDays: 6, look: { view: 'rain' } });
widget(5, 9, 1, 4, 2, { widgetId: 'telemetry', title: 'Rings', interval: 5000, ...styled('solid', { view: 'rings' }) });

widget(5, 1, 3, 3, 2, { widgetId: 'weather', city: 'Reykjavik', latitude: 64.1466, longitude: -21.9426, showForecast: true, forecastDays: 6, ...styled('tinted', { view: 'ranges' }) });
widget(5, 4, 3, 3, 2, { widgetId: 'monitor', title: 'Status', refreshSec: 60, items: [], look: { view: 'grid' } });
widget(5, 7, 3, 2, 2, {
    widgetId: 'notepad',
    text: '<div><b>Make it yours</b></div><div>Edit mode, then a tile’s menu → Edit → Personalize.</div>',
    ...styled('yellow', { view: 'lined' }),
});

const looks = section(5, 9, 3, 4, 2, 'Bookmark styles');
bookmark(5, looks, 1, 1, 'github', 'Plain', 'https://github.com');
bookmark(5, looks, 2, 1, 'grafana', 'Tinted', 'https://grafana.com', styled('tinted'));
bookmark(5, looks, 3, 1, 'home-assistant', 'Solid', 'https://www.home-assistant.io', styled('solid'));
bookmark(5, looks, 4, 1, 'jellyfin', 'Line', 'https://jellyfin.org', styled('line'));
bookmark(5, looks, 1, 2, 'nextcloud', 'Clean', 'https://nextcloud.com', styled('clean'));
bookmark(5, looks, 2, 2, 'vaultwarden', 'Red border', 'https://github.com/dani-garcia/vaultwarden', styled('plain', { edge: '#ef4444', width: 2 }));
bookmark(5, looks, 3, 2, 'open-webui', 'Dashed', 'https://openwebui.com', styled('plain', { edge: '#8b5cf6', width: 2, line: 'dashed' }));
bookmark(5, looks, 4, 2, 'immich', 'Rounded', 'https://immich.app', styled('tinted', { bgColor: '#f472b6', edge: '#f472b6', corners: 'round' }));

export const DEFAULT_ITEMS: GridItem[] = items;
