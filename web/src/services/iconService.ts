/**
 * Icon Service
 * Handles fetching and caching of dashboard icons from Homarr Labs
 * Sources: https://github.com/homarr-labs/dashboard-icons
 */

import { searchIcons as searchIconsPure } from './iconSearch';
import { ownIcons } from './ownIcons';

export interface IconInfo {
    name: string;
    url: string;
    provider: string; // The group name (e.g., 'homarr-labs/dashboard-icons')
    format: 'webp' | 'svg' | 'png';
}

interface IconProvider {
    id: string;
    name: string;
    url: string; // URL to the index JSON
    prefix: string; // Base URL for actual image files
    format: 'webp' | 'svg' | 'png';
    parser: (data: any, prefix: string, name: string) => IconInfo[];
}

/** What most self-hosted boards have. */
const POPULAR = [
    'github', 'gitlab', 'docker', 'proxmox', 'truenas', 'plex', 'jellyfin', 'nextcloud', 'cloudflare', 'nginx', 'traefik',
    'home-assistant', 'immich', 'grafana', 'portainer', 'pi-hole', 'adguard-home', 'vaultwarden', 'sonarr', 'radarr',
    'qbittorrent', 'uptime-kuma', 'synology', 'gitea',
];

class IconService {
    private icons: IconInfo[] = [];
    private loaded: boolean = false;
    private loading: boolean = false;
    private fallback: boolean = false;

    private BASE_URL = 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons';

    private PROVIDERS: IconProvider[] = [
        {
            id: 'homarr',
            name: 'homarr-labs/dashboard-icons',
            url: 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/tree.json',
            prefix: 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/',
            format: 'svg',
            parser: (data, prefix, name) => {
                const list: string[] = Array.isArray(data) ? data : (data.svg || data.webp || data.png || []);
                return list
                    .filter((item: string) => item.endsWith('.svg'))
                    .map((filename: string) => ({
                        name: filename.replace(/\.svg$/, ''),
                        url: `${prefix}${filename}`,
                        provider: name,
                        format: 'svg' as const
                    }));
            }
        },
        {
            id: 'selfhst',
            name: 'selfhst/icons',
            url: 'https://cdn.jsdelivr.net/gh/selfhst/icons@main/index.json',
            prefix: 'https://cdn.jsdelivr.net/gh/selfhst/icons@main/svg/',
            format: 'svg',
            parser: (data, prefix, name) => {
                const list = Array.isArray(data) ? data : [];
                return list
                    .filter((item: any) => item.SVG === 'Yes')
                    .map((item: any) => ({
                        name: item.Name || item.Reference,
                        url: `${prefix}${item.Reference}.svg`,
                        provider: name,
                        format: 'svg' as const
                    }));
            }
        },
        {
            id: 'loganmarchione',
            name: 'loganmarchione/homelab-svg-assets',
            url: 'https://cdn.jsdelivr.net/gh/loganmarchione/homelab-svg-assets@main/icons.json',
            prefix: 'https://cdn.jsdelivr.net/gh/loganmarchione/homelab-svg-assets@main/',
            format: 'svg',
            parser: (data, prefix, name) => {
                const list = data.icons || [];
                return list.map((item: any) => ({
                    name: item.name,
                    url: `${prefix}${item.path.replace('./', '')}`,
                    provider: name,
                    format: 'svg' as const
                }));
            }
        },
        {
            id: 'papirus',
            name: 'PapirusDevelopmentTeam/papirus-icon-theme',
            url: 'https://api.github.com/repos/PapirusDevelopmentTeam/papirus-icon-theme/git/trees/master:Papirus/64x64/apps',
            prefix: 'https://cdn.jsdelivr.net/gh/PapirusDevelopmentTeam/papirus-icon-theme@master/Papirus/64x64/apps/',
            format: 'svg',
            parser: (data, prefix, name) => {
                const list = data.tree ? data.tree : [];
                return list
                    .filter((item: any) => item.path && item.path.endsWith('.svg') && item.mode !== '120000')
                    .map((item: any) => ({
                        name: item.path.replace(/\.svg$/, ''),
                        url: `${prefix}${item.path}`,
                        provider: name,
                        format: 'svg' as const
                    }));
            }
        }
    ];

    async loadIcons(): Promise<IconInfo[]> {
        if (this.loaded) return this.icons;
        if (this.loading) {
            await new Promise(resolve => setTimeout(resolve, 100));
            return this.loadIcons();
        }

        this.loading = true;

        try {
            const fetchPromises = this.PROVIDERS.map(async (provider) => {
                try {
                    const res = await fetch(provider.url);
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const data = await res.json();
                    return provider.parser(data, provider.prefix, provider.name);
                } catch (err) {
                    console.error(`[IconService] Failed to load provider ${provider.name}`, err);
                    return [];
                }
            });

            // Await all fetches
            const results = await Promise.all(fetchPromises);

            // Flatten the array of arrays
            let allIcons = results.flat();

            if (allIcons.length === 0) {
                allIcons = this.getFallbackIcons();
                this.fallback = true;
            }

            // Our own marks go first, whatever the libraries answered: no library has them.
            this.icons = [...ownIcons(), ...allIcons];
            this.loaded = true;
            this.loading = false;
            return this.icons;

        } catch (error) {
            console.error('[IconService] Global failure loading icons:', error);
            this.loading = false;
            this.icons = [...ownIcons(), ...this.getFallbackIcons()];
            this.fallback = true;
            this.loaded = true;
            return this.icons;
        }
    }

    private getFallbackIcons(): IconInfo[] {
        return POPULAR.map(name => ({
            name,
            url: `${this.BASE_URL}/svg/${name}.svg`,
            provider: 'homarr-labs/dashboard-icons',
            format: 'svg' as const
        }));
    }

    /** The marks most looked for, to choose from before typing. Empty until the libraries are read, or when they have none of them. */
    popularIcons(): IconInfo[] {
        return POPULAR.flatMap(name => this.icons.find(i => i.name === name) ?? []);
    }

    /**
     * True when the libraries' indexes were read. False means only the handful
     * of built-in names are known, because none could be reached — a name
     * missing from that list says nothing about whether the library has it.
     */
    hasFullIndex(): boolean {
        return this.loaded && !this.fallback;
    }

    /** Every icon the libraries listed (the built-in few when none could be reached). */
    allIcons(): IconInfo[] {
        return this.icons;
    }

    searchIcons(query: string, limit: number = 12): IconInfo[] {
        return searchIconsPure(this.icons, query, limit);
    }

    getIconUrl(iconName: string): string {
        return `${this.BASE_URL}/webp/${iconName}.webp`;
    }
}

export const iconService = new IconService();
