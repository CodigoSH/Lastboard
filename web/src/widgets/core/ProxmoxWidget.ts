import { i18n } from '../../services/i18n';
import { boardOf, readShared } from '../../services/board';
import { loadProxmoxLinks, linkFor } from '../../services/proxmoxLinks';
import { loadProxmox, iconKey, type PxHost } from '../../services/proxmoxApi';
import { resolveIconUrl } from '../../services/iconUrl';
import { whenVisible } from '../../services/whenVisible';
import { guestLabel } from '../../services/proxmoxGuests';
import { guestSel, proxmoxSpec, type ProxmoxSettings, type WGuest, type WidgetInput, type WNode } from '../../services/proxmoxWidget';
import { accessAllows } from '../../services/access';
import { apiService } from '../../services/apiService';
import { infraBytes, infraNumber } from '../../services/infraFigures';
import { userStore } from '../../store/userStore';
import { eventBus, EVENTS } from '../../services/EventBus';
import { InfraTile } from '../shell/infraTile';
import type { Shape } from '../shell/figure';
import { readLook } from '../../services/widgetLook';
import { arrive } from '../shell/arrive';

interface PxOverview {
    nodes: WNode[];
    guests: WGuest[];
    /** The hypervisors that did not answer, and why. */
    failed: { name: string; error: string }[];
    /** Icons the operator chose on the page, keyed "host|node|vmid". */
    icons: Record<string, string>;
}

/**
 * Why there is nothing to list, when no hypervisor could be read: the reason they all give, or that it could not
 * connect when they differ. Empty when any of them was read, or there is none to ask.
 */
function unreadKey(hosts: PxHost[]): string {
    if (!hosts.length || !hosts.every(h => h.error)) return '';
    return hosts.every(h => h.error === hosts[0]!.error) ? hosts[0]!.error! : 'proxmox.connection_error';
}

/**
 * Every connected hypervisor folded into the one list a tile can show.
 *
 * A widget that showed only the first would go quiet about the machine that
 * actually went down, which is the one thing it is on the board to say.
 */
function mergeHosts(hosts: PxHost[]): PxOverview {
    const out: PxOverview = { nodes: [], guests: [], failed: [], icons: {} };
    for (const h of hosts) {
        if (h.error) { out.failed.push({ name: h.name, error: h.error }); continue; }
        for (const n of h.nodes || []) out.nodes.push({ ...n, hostName: h.name });
        for (const g of h.guests || []) out.guests.push({ ...g, host: h.id, power: h.caps?.power === true });
        Object.assign(out.icons, h.icons || {});
    }
    return out;
}

interface ProxmoxConfig {
    refreshSec: number;
    /** Which machines are on the tile, in what order, under what name, and what it says of them. */
    settings: ProxmoxSettings;
    look?: unknown;
    /** On a board somebody else shared: read by the server for whoever looks. */
    shared?: boolean;
}

/** What the server answers for a shared one: only the machines its owner lets be seen. */
interface SharedReading {
    hosts: PxHost[];
    settings: { parts: ProxmoxSettings['guestConfig']; order: ProxmoxSettings['guestOrder'] };
}

const DEFAULT_REFRESH_SEC = 30;

/**
 * The hypervisor underneath, on the board beside the things it runs.
 *
 * What it adds over the Docker widget — and the reason it exists — is the health
 * of the node. Docker can say a container stopped; only this
 * can say the machine it lived on is at 90% memory.
 *
 * A click on a row opens the page with that machine in its panel; an account that may, starts,
 * shuts down and restarts them from the foot.
 */
class ProxmoxWidget extends HTMLElement {
    private _itemId = 0;
    private _config: ProxmoxConfig = { refreshSec: DEFAULT_REFRESH_SEC, settings: {} };
    private data: PxOverview | null = null;
    private loaded = false;
    private error = '';
    private arranged: Pick<ProxmoxSettings, 'guestConfig' | 'guestOrder'> = {};
    private timer: ReturnType<typeof setInterval> | null = null;
    private readonly _tile: InfraTile;
    private _unsubscribe: (() => void) | null = null;
    private _unsubscribeI18n: (() => void) | undefined;
    private _unsubscribeUser: (() => void) | undefined;

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        // The name, when there is one, is the pill on the tile's border: the body is all there is.
        this._tile = new InfraTile(this, {
            spec: () => proxmoxSpec(this.input()),
            shape: () => readLook(this._config),
            all: () => !this._config.shared && eventBus.emit(EVENTS.SHOW_PROXMOX_PAGE, { tab: 'machines' }),
            open: sel => !this._config.shared && eventBus.emit(EVENTS.SHOW_PROXMOX_PAGE, { tab: 'machines', sel, panel: true }),
            ask: (action, sel) => this.ask(action, sel),
            act: (action, sel) => this.act(action, sel),
        });
    }

    static get observedAttributes() { return ['item-id']; }

    attributeChangedCallback(name: string, _old: string, val: string) {
        if (name === 'item-id') this._itemId = parseInt(val);
    }

    /** The tile as it would be with another look, for the settings to show before it is saved. */
    drawnWith(shape: Shape, draft?: object, size?: { w: number; h: number }): string {
        const saved = this._config;
        if (draft) this._config = this.parseConfig(draft);
        try { return this._tile.drawnWith(shape, null, size); } finally { this._config = saved; }
    }

    connectedCallback() {
        arrive(this);
        this.readConfig();
        this._tile.connect();
        this.refreshBody();
        this.load();
        this.restartTimer();

        this._unsubscribe = boardOf(this).subscribe((state) => {
            if (!this._itemId) return;
            const item = state.items.find(i => i.id === this._itemId);
            if (!item?.content) return;
            try {
                const data = typeof item.content === 'string' ? JSON.parse(item.content) : item.content;
                if (data.widgetId !== 'proxmox') return;
                const next = this.parseConfig(data);
                const intervalChanged = next.refreshSec !== this._config.refreshSec;
                const changed = JSON.stringify(next) !== JSON.stringify(this._config);
                this._config = next;
                if (changed) this.refreshBody();
                if (intervalChanged) this.restartTimer();
            } catch { /* keep the current config */ }
        });

        this._unsubscribeI18n = i18n.subscribe(() => this.refreshBody());
        // What the account may do decides which buttons there are.
        this._unsubscribeUser = userStore.subscribe(() => this.refreshBody());
    }

    disconnectedCallback() {
        this._tile.disconnect();
        if (this.timer) clearInterval(this.timer);
        if (this._unsubscribe) this._unsubscribe();
        if (this._unsubscribeI18n) this._unsubscribeI18n();
        if (this._unsubscribeUser) this._unsubscribeUser();
    }

    private parseConfig(data: any): ProxmoxConfig {
        const map = (v: unknown) => (v && typeof v === 'object' ? v as any : undefined);
        return {
            refreshSec: Number(data.refreshSec) > 0 ? Number(data.refreshSec) : DEFAULT_REFRESH_SEC,
            look: data.look,
            shared: data.shared === true,
            settings: {
                guestConfig: map(data.guestConfig),
                guestOrder: map(data.guestOrder),
                showNew: data.showNew === false ? false : undefined,
                show: map(data.show),
                showAll: data.showAll !== false,
                // What there was before `show`, still read from a widget that has not been saved since.
                showNode: data.showNode !== false,
                metrics: map(data.metrics),
            },
        };
    }

    private readConfig() {
        const item = boardOf(this).getState().items.find(i => i.id === this._itemId);
        if (!item?.content) return;
        try {
            const data = typeof item.content === 'string' ? JSON.parse(item.content) : item.content;
            this._config = this.parseConfig(data);
        } catch { /* defaults */ }
    }

    private restartTimer() {
        if (this.timer) clearInterval(this.timer);
        this.timer = setInterval(whenVisible(() => this.load()), this._config.refreshSec * 1000);
    }

    // ── Data ──

    private async load() {
        // Which machine backs which bookmark, from every board: see
        // proxmoxLinks. It arrives on its own and repaints when it does.
        const shared = this._config.shared;
        if (!shared) loadProxmoxLinks().then(() => { if (this.isConnected) this.refreshBody(); }).catch(() => { });
        try {
            // Every connected hypervisor, folded into one tile.
            let hosts: PxHost[];
            if (shared) {
                const reading = await readShared<SharedReading>(this, this._itemId);
                hosts = reading.hosts;
                this.arranged = { guestConfig: reading.settings.parts, guestOrder: reading.settings.order };
            } else hosts = await loadProxmox();
            this.data = mergeHosts(hosts);
            this.error = unreadKey(hosts);
        } catch (e: any) {
            // The server answers in translation keys; anything else is shown as
            // a generic failure rather than raw English.
            const key = typeof e?.message === 'string' ? e.message.trim() : '';
            this.error = /^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(key) ? key : 'proxmox.connection_error';
        }
        this.loaded = true;
        this.refreshBody();
    }

    // ── Starting and stopping ──

    private guestOf(sel: string): WGuest | undefined {
        return this.data?.guests.find(g => guestSel(g) === sel);
    }

    /** Every one is asked, as on the page: a machine can be the thing the rest of the house runs on. */
    private ask(action: string, sel: string) {
        const g = this.guestOf(sel);
        if (!g) return null;
        const button = i18n.t(action === 'start' ? 'docker.action_start' : action === 'reboot' ? 'docker.action_restart' : 'widget.proxmox.shut_down');
        const link = linkFor(g);
        // The consequence, not just the question: a button cannot say "and your photo library goes with it".
        const message = action === 'start' ? i18n.t('widget.proxmox.confirm_start')
            : link && action !== 'reboot' ? `${i18n.t('proxmox.stopped_breaks')} ${link.label || g.name}`
                : i18n.t(action === 'reboot' ? 'widget.proxmox.confirm_restart' : 'widget.proxmox.confirm_stop');
        return { title: `${button}: ${guestLabel(this._config.settings, g.host, g.vmid, g.name)}`, message, button };
    }

    private async act(action: string, sel: string): Promise<void> {
        const g = this.guestOf(sel);
        if (!g) return;
        try {
            await apiService.post('/api/proxmox/power', { host: g.host, node: g.node, kind: g.kind, vmid: g.vmid, action });
            eventBus.emit(EVENTS.NOTIFY, { message: i18n.t('docker.action_success'), type: 'success' });
            // It is a task of the hypervisor's: done a moment later, or when the machine has finished shutting down.
            await new Promise(done => setTimeout(done, 3000));
        } catch (err) {
            // The reason is given when it has words here.
            const reason = (err as Error).message;
            eventBus.emit(EVENTS.NOTIFY, { message: i18n.t(i18n.t(reason) !== reason ? reason : 'docker.action_error'), type: 'error' });
        }
        await this.load();
    }

    // ── What it says ──

    /** The bookmark a machine serves: the owner's, never one of whoever looks. */
    private linkOf(g: WGuest) {
        return this._config.shared ? null : linkFor(g);
    }

    private input(): WidgetInput {
        const t = (key: string, params?: Record<string, string>) => i18n.t(key, params);
        const icons = this.data?.icons ?? {};
        return {
            nodes: this.data?.nodes ?? [],
            guests: this.data?.guests ?? [],
            failed: this.data?.failed ?? [],
            settings: { ...this._config.settings, ...this.arranged },
            canAct: !this._config.shared && accessAllows(userStore.getUser(), 'proxmox_control'),
            // Same order as the page: what the operator chose, then the bookmark's, then the board's fallback.
            faceOf: g => {
                const face = icons[iconKey(g.host, g.node, g.vmid)] || this.linkOf(g)?.icon || '';
                return face ? resolveIconUrl(face) : '';
            },
            linked: g => !!this.linkOf(g),
            t,
            num: infraNumber,
            bytes: infraBytes,
            state: !this.loaded ? t('general.loading') : this.error ? t(this.error) : undefined,
        };
    }

    private refreshBody(): void {
        this._tile.paint();
    }
}

if (!customElements.get('widget-proxmox')) {
    customElements.define('widget-proxmox', ProxmoxWidget);
}
