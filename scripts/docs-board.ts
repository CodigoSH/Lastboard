/**
 * The full board the manual and the clips are made with. A new install gets a much smaller one
 * (internal/web/api/helpers.go), which would leave the pictures with little to show.
 */
import type { Database } from 'bun:sqlite';

type Entry = [x: number, y: number, icon: string, label: string, url: string];

const SECTIONS: { x: number; y: number; w: number; h: number; title: string; bookmarks: Entry[] }[] = [
    { x: 1, y: 3, w: 3, h: 2, title: 'Media', bookmarks: [
        [1, 1, 'plex', 'Plex', 'https://plex.tv'],
        [2, 1, 'jellyfin', 'Jellyfin', 'https://jellyfin.org'],
        [3, 1, 'sonarr', 'Sonarr', 'https://sonarr.tv'],
        [1, 2, 'radarr', 'Radarr', 'https://radarr.video'],
        [2, 2, 'prowlarr', 'Prowlarr', 'https://prowlarr.com'],
        [3, 2, 'overseerr', 'Overseerr', 'https://overseerr.dev'],
    ] },
    { x: 4, y: 3, w: 4, h: 2, title: 'Self-Hosted Apps', bookmarks: [
        [1, 1, 'nextcloud', 'Nextcloud', 'https://nextcloud.com'],
        [2, 1, 'immich', 'Immich', 'https://immich.app'],
        [3, 1, 'vaultwarden', 'Vaultwarden', 'https://github.com/dani-garcia/vaultwarden'],
        [4, 1, 'open-webui', 'Open WebUI', 'https://openwebui.com'],
        [1, 2, 'paperless-ngx', 'Paperless', 'https://docs.paperless-ngx.com'],
        [2, 2, 'audiobookshelf', 'Audiobookshelf', 'https://www.audiobookshelf.org'],
        [3, 2, 'linkwarden', 'Linkwarden', 'https://linkwarden.app'],
        [4, 2, 'freshrss', 'FreshRSS', 'https://freshrss.org'],
    ] },
    { x: 8, y: 3, w: 3, h: 2, title: 'Infrastructure', bookmarks: [
        [1, 1, 'proxmox', 'Proxmox', 'https://www.proxmox.com'],
        [2, 1, 'portainer', 'Portainer', 'https://www.portainer.io'],
        [3, 1, 'pi-hole', 'Pi-hole', 'https://pi-hole.net'],
        [1, 2, 'home-assistant', 'Home Assistant', 'https://www.home-assistant.io'],
        [2, 2, 'grafana', 'Grafana', 'https://grafana.com'],
        [3, 2, 'uptime-kuma', 'Uptime Kuma', 'https://github.com/louislam/uptime-kuma'],
    ] },
];

const LOOSE: Entry[] = [
    [12, 1, 'github-light', 'GitHub', 'https://github.com'],
    [11, 3, 'google', 'Google', 'https://google.com'],
    [12, 3, 'youtube', 'YouTube', 'https://youtube.com'],
    [11, 4, 'gmail', 'Gmail', 'https://mail.google.com'],
    [12, 4, 'cloudflare', 'Cloudflare', 'https://dash.cloudflare.com'],
];

/**
 * Puts the full board in place of the starter one's bookmarks and sections. Its widgets stay. Call it before the
 * first request for the dashboards, which adopts the items that have none.
 */
export function fillBoard(db: Database) {
    db.run(`DELETE FROM items WHERE user_id = 1 AND type IN ('bookmark', 'section')`);
    const bookmark = ([x, y, icon, label, url]: Entry, parent: number | null) => {
        const content = JSON.stringify({ label, url, icon: `https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/webp/${icon}.webp`, iconName: icon, openInNewTab: true });
        db.run(`INSERT INTO items (user_id, parent_id, type, x, y, w, h, content, url) VALUES (1, ?, 'bookmark', ?, ?, 1, 1, ?, ?)`,
            [parent, x, y, content, url]);
    };
    for (const s of SECTIONS) {
        const { lastInsertRowid } = db.run(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (1, 'section', ?, ?, ?, ?, ?)`,
            [s.x, s.y, s.w, s.h, JSON.stringify({ title: s.title })]);
        for (const b of s.bookmarks) bookmark(b, Number(lastInsertRowid));
    }
    for (const b of LOOSE) bookmark(b, null);
}
