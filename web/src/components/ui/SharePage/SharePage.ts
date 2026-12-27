import { adoptSharedStyles } from '../../../services/sharedStyles';
import { apiService } from '../../../services/apiService';
import { ShownBoard } from '../../../services/board';
import { eventBus, EVENTS } from '../../../services/EventBus';
import { i18n } from '../../../services/i18n';
import { PageNav, type NavState } from '../../../services/pageNav';
import { saveErrorMessage } from '../../../services/saveError';
import { statusesOf } from '../../../services/StatusService';
import { WidgetContentHelper } from '../../../services/widgetContentHelper';
import { windowOver } from '../../../services/windowOver';
import { dashboardStore } from '../../../store/dashboardStore';
import type { GridItem } from '../../../types';
import type { BookmarkGrid } from '../../dashboard/BookmarkGrid/BookmarkGrid';
import { errorHtml } from '../infra/infra.template';
import { copyHtml, noteHtml, pageTabsHtml, peopleHtml, shellHtml, stageHtml, zeroHtml, type Note, type Tab } from './SharePage.template';
import { countSeen, keptHidden, samePerson, toggled, toSave, undecided, visibleItems, widgetKind, type Person } from './shareState';
import settingsCss from '../SettingsContent/SettingsContent.css' with { type: 'text' };
import infraCss from '../infra/infra.css' with { type: 'text' };
import css from './SharePage.css' with { type: 'text' };

const TABS: readonly Tab[] = ['pick', 'as'];

/** How wide the board is drawn before it is made to fit: that of a usual screen. */
const BOARD_WIDTH = 1400;

/** What somebody sees of each widget with data, by its kind. */
const SAYS = new Set(['telemetry', 'monitor', 'proxmox', 'docker', 'service', 'api']);

/** Where a board of the account is shared, and what each person sees of it. */
class SharePage extends HTMLElement {
    private board = 0;
    private items: GridItem[] = [];
    private people: Person[] = [];
    private saved: Person[] = [];
    private who: number | null = null;
    private tab: Tab = 'pick';
    /** The item touched last, which the line over the board speaks of. */
    private touched: number | null = null;
    private copying = false;
    private saving = false;
    private failed = '';
    private run = 0;
    private asRun = 0;
    private shown: ShownBoard | null = null;
    private statuses: Awaited<ReturnType<typeof statusesOf>> = new Map();
    private grid: BookmarkGrid | null = null;
    /** What the stage holds, so that it is built again only for something else. */
    private staged = '';
    private readonly nav = new PageNav('share', history, TABS);
    private readonly phone = window.matchMedia('(max-width: 767px)');
    private readonly fits = new ResizeObserver(() => this.fit());
    private stopWords: (() => void) | undefined;

    constructor() {
        super();
        const root = this.attachShadow({ mode: 'open' });
        adoptSharedStyles(root);
        root.addEventListener('click', this.onClick);
        root.addEventListener('change', this.onChange);
    }

    connectedCallback() {
        this.stopWords = i18n.subscribe(() => this.build());
        window.addEventListener('keydown', this.onKey);
        window.addEventListener('popstate', this.onPop);
        this.phone.addEventListener('change', this.onPhone);
    }

    disconnectedCallback() {
        this.stopWords?.();
        window.removeEventListener('keydown', this.onKey);
        window.removeEventListener('popstate', this.onPop);
        this.phone.removeEventListener('change', this.onPhone);
        this.fits.disconnect();
    }

    async open(target: { sel?: string; tab?: string } = {}) {
        const board = Number(target.sel);
        const own = dashboardStore.ownDashboards.find(d => d.id === board);
        if (!own) return;
        // What was left without saving is still there when it is the same board.
        const kept = board === this.board && this.changed().length > 0;
        if (!kept) Object.assign(this, { people: [], saved: [], who: null });
        this.board = board;
        this.tab = target.tab === 'as' ? 'as' : 'pick';
        this.touched = null;
        this.failed = '';
        this.copying = false;
        this.items = [];
        this.statuses = new Map();
        this.setAttribute('open', '');
        document.body.style.overflow = 'hidden';
        eventBus.emit(EVENTS.SHARE_PAGE_CHANGED, { open: true });
        this.nav.open(this.navState());
        this.nav.replace(this.navState());
        this.build();
        await this.load(kept);
    }

    /** Closes it and says how many steps of the history that takes back. */
    close(): number {
        const steps = this.nav.close();
        this.hide();
        return steps;
    }

    private hide() {
        if (!this.hasAttribute('open')) return;
        this.run++;
        this.asRun++;
        this.removeAttribute('open');
        document.body.style.overflow = '';
        this.clearStage();
        eventBus.emit(EVENTS.SHARE_PAGE_CHANGED, { open: false });
        if (this.changed().length) window.notifier?.show(i18n.t('share.left_unsaved', { board: this.boardName() }), 'warning');
    }

    private navState(): NavState { return { tab: this.tab, sel: String(this.board) }; }

    private async load(kept: boolean) {
        const run = ++this.run;
        const open = dashboardStore.getState();
        try {
            const [people, items] = await Promise.all([
                apiService.get<Person[]>(`/api/dashboards/${this.board}/shares`),
                open.currentDashboardId === this.board && !open.loading ? open.items
                    : apiService.get<GridItem[]>(`/api/dashboard?dashboard_id=${this.board}`),
            ]);
            if (run !== this.run) return;
            this.items = items;
            this.saved = people;
            const drafts = new Map(kept ? this.people.map(p => [p.id, p]) : []);
            this.people = people.map(p => (drafts.has(p.id) ? { ...p, active: drafts.get(p.id)!.active, items: drafts.get(p.id)!.items } : p));
            this.who ??= (people.find(p => p.active) ?? people[0])?.id ?? null;
        } catch {
            if (run !== this.run) return;
            this.failed = i18n.t('share.failed');
        }
        this.paint();
        if (!this.person || this.phone.matches) return;
        this.statuses = await statusesOf(this.items);
        if (run === this.run) this.shown?.setStatuses(this.statuses);
    }

    /* ------------------------------------------------------------ what it holds */

    private get person(): Person | undefined { return this.people.find(p => p.id === this.who); }

    private boardName(): string {
        return i18n.t(dashboardStore.getState().dashboards.find(d => d.id === this.board)?.name ?? '');
    }

    private isChanged(p: Person): boolean {
        const was = this.saved.find(s => s.id === p.id);
        return !!was && !samePerson(was, p);
    }

    private changed(): Person[] { return this.people.filter(p => this.isChanged(p)); }

    private change(id: number, to: Partial<Person>) {
        this.people = this.people.map(p => (p.id === id ? { ...p, ...to } : p));
    }

    /** What an item is called: its name, or what it is. */
    private nameOf(item: GridItem): string {
        const c = WidgetContentHelper.parse(item.content) as Record<string, unknown>;
        const own = String((item.type === 'bookmark' ? c.label : c.title) ?? '').trim();
        return own || i18n.t(item.type === 'widget' ? `widget.${widgetKind(item)}.name` : `type.${item.type}`);
    }

    /* ------------------------------------------------------------------ drawing */

    private $(id: string): HTMLElement | null { return this.shadowRoot!.getElementById(id); }

    private build() {
        this.clearStage();
        this.shadowRoot!.innerHTML = `<style>${settingsCss}</style><style>${infraCss}</style><style>${css}</style>`
            + shellHtml((key, params) => i18n.t(key, params));
        if (this.hasAttribute('open')) this.paint();
    }

    private paint() {
        const t = (key: string, params?: Record<string, string>) => i18n.t(key, params);
        const num = (n: number) => i18n.formatNumber(n);
        this.$('board')!.textContent = `· ${this.boardName()}`;
        const changes = this.changed().length;
        this.$('unsaved')!.textContent = changes ? t('share.unsaved') : '';
        this.$('save')!.toggleAttribute('disabled', !changes || this.saving);
        if (this.failed) {
            this.$('people')!.innerHTML = errorHtml(this.failed);
            this.clearStage();
            return;
        }
        if (!this.saved.length && !this.items.length) return;
        this.keepingFocus(this.$('people')!, () => peopleHtml(this.people.map(p => ({
            ...p, ...countSeen(this.items, p.items), undecided: undecided(this.items, p).size, changed: this.isChanged(p), chosen: p.id === this.who,
        })), t, num));
        const p = this.person;
        const tabs = this.$('tabs')!;
        tabs.style.visibility = p?.active ? '' : 'hidden';
        if (p) this.keepingFocus(tabs, () => pageTabsHtml(this.tab, p.name, t));
        this.paintStage();
    }

    /** Writes it afresh and leaves the keyboard on the same control. */
    private keepingFocus(box: HTMLElement, html: () => string) {
        const held = box.contains(this.shadowRoot!.activeElement) ? this.shadowRoot!.activeElement as HTMLElement : null;
        const same = held && ['data-person', 'data-to', 'data-tab', 'data-act', 'data-copy'].filter(a => held.hasAttribute(a))
            .map(a => `[${a}="${held.getAttribute(a)}"]`).join('');
        const top = box.scrollTop;
        box.innerHTML = html();
        box.scrollTop = top;
        if (same) box.querySelector<HTMLElement>(`${held!.localName}${same}`)?.focus({ preventScroll: true });
    }

    private paintStage() {
        const p = this.person;
        const stage = this.$('stage')!;
        if (!p || this.phone.matches) { this.clearStage(); return; }
        const t = (key: string, params?: Record<string, string>) => i18n.t(key, params);
        const num = (n: number) => i18n.formatNumber(n);
        const wanted = p.active ? `${this.tab} ${this.tab === 'as' ? p.id : ''}` : `none ${p.id}`;
        if (wanted !== this.staged) {
            this.clearStage();
            this.staged = wanted;
            stage.innerHTML = p.active ? stageHtml : zeroHtml(p.id, p.name, t);
            if (p.active) {
                this.$('view')!.classList.toggle('as', this.tab === 'as');
                this.fits.observe(this.$('view')!);
                if (this.tab === 'as') void this.showAs(p); else this.show(new ShownBoard(this.items));
            }
        }
        if (!p.active) return;
        const count = countSeen(this.items, p.items);
        this.$('st-title')!.textContent = t(this.tab === 'as' ? 'share.board_of' : 'share.sees_title', { person: p.name });
        this.$('st-count')!.textContent = t('share.items_of', { n: num(count.seen), total: num(count.total) });
        const others = this.people.filter(o => o.id !== p.id && (o.active || o.shared));
        this.keepingFocus(this.$('copy')!, () => (this.tab === 'pick'
            ? copyHtml(this.copying, others.map(o => ({ ...o, ...countSeen(this.items, o.items) })), t, num) : ''));
        this.keepingFocus(this.$('st-note')!, () => noteHtml(this.note(p), p.name, t, num));
        if (this.tab === 'pick') this.dress(p);
    }

    private note(p: Person): Note {
        if (this.tab === 'as') return { kind: 'as' };
        const item = this.items.find(i => i.id === this.touched);
        const hidden = !!item && !visibleItems(this.items, p.items).has(item.id);
        const kind = item && widgetKind(item);
        const says = item?.type === 'bookmark' ? 'share.hint_bookmark' : kind && SAYS.has(kind) ? `share.hint_${kind}` : undefined;
        if (item && kind && says && !hidden) return { kind: 'item', name: this.nameOf(item), hidden, says };
        const count = undecided(this.items, p).size;
        if (count) return { kind: 'new', count };
        return item ? { kind: 'item', name: this.nameOf(item), hidden, says } : { kind: 'idle' };
    }

    private dress(p: Person) {
        if (!this.grid) return;
        const seen = visibleItems(this.items, p.items);
        const names = new Map(this.items.map(i => [i.id, this.nameOf(i)]));
        this.grid.picks = {
            off: new Set(this.items.filter(i => !seen.has(i.id)).map(i => i.id)),
            fresh: undecided(this.items, p),
            label: (id, off) => i18n.t(off ? 'share.show_item' : 'share.hide_item', { name: names.get(id) ?? '' }),
            freshWord: i18n.t('share.new'),
        };
    }

    /** The board as that person will have it: made by the server, by the same rules that will give it to them. */
    private async showAs(p: Person) {
        const run = ++this.asRun;
        const items = toSave(this.items, p).items;
        try {
            const theirs = await apiService.post<GridItem[]>(`/api/dashboards/${this.board}/shares/preview`, { user_id: p.id, items });
            if (run !== this.asRun) return;
            this.show(new ShownBoard(theirs, { as: p.id, items }));
        } catch {
            if (run === this.asRun) this.$('fit')!.innerHTML = errorHtml(i18n.t('share.failed'));
        }
    }

    private show(board: ShownBoard) {
        this.shown = board;
        board.setStatuses(this.statuses);
        const grid = document.createElement('bookmark-grid') as BookmarkGrid;
        grid.shown = board;
        grid.addEventListener('pick-item', this.onPick as EventListener);
        this.grid = grid;
        if (this.tab === 'pick' && this.person) this.dress(this.person);
        this.$('fit')!.replaceChildren(grid);
        this.fits.observe(grid);
        this.fit();
    }

    private clearStage() {
        this.fits.disconnect();
        this.grid = null;
        this.shown = null;
        this.staged = '';
        this.$('stage')?.replaceChildren();
    }

    /** Makes the whole width of the board fit, and never larger than it is. */
    private fit() {
        const view = this.$('view'), fit = this.$('fit');
        if (!view || !fit || !this.grid) return;
        const scale = Math.min(1, (view.clientWidth - 40) / BOARD_WIDTH);
        this.grid.style.transform = `scale(${scale})`;
        fit.style.width = `${BOARD_WIDTH * scale}px`;
        fit.style.height = `${this.grid.offsetHeight * scale}px`;
    }

    /* ----------------------------------------------------------------- pressing */

    private readonly onPhone = () => { if (this.hasAttribute('open')) this.paint(); };

    private readonly onPick = (e: CustomEvent<number>) => {
        const p = this.person;
        if (!p) return;
        this.touched = e.detail;
        this.copying = false;
        this.change(p.id, { items: toggled(this.items, p.items, e.detail) });
        this.paint();
    };

    private readonly onChange = (e: Event) => {
        const input = (e.target as HTMLElement).closest<HTMLInputElement>('input[data-person]');
        if (input) this.share(Number(input.dataset.person), input.checked);
    };

    private share(id: number, active: boolean) {
        this.change(id, { active });
        this.choose(id);
    }

    private choose(id: number) {
        this.who = id;
        this.touched = null;
        this.copying = false;
        if (!this.person?.active) this.go('pick');
        this.paint();
    }

    private go(tab: Tab) {
        this.tab = tab;
        this.copying = false;
        this.nav.replace(this.navState());
    }

    private readonly onClick = (e: Event) => {
        const on = (selector: string) => (e.target as HTMLElement).closest<HTMLElement>(selector);
        if (on('#hp-close')) { this.close(); return; }
        if (on('#save')) { void this.save(); return; }
        const to = on('[data-to]'), share = on('[data-share]'), tab = on('[data-tab]'), copy = on('[data-copy]'), act = on('[data-act]')?.dataset.act;
        if (to) this.choose(Number(to.dataset.to));
        else if (share) this.share(Number(share.dataset.share), true);
        else if (tab) { this.go(tab.dataset.tab as Tab); this.paint(); }
        else if (copy) this.copyFrom(Number(copy.dataset.copy));
        else if (act === 'keep' && this.person) {
            this.change(this.person.id, { items: keptHidden(this.items, this.person.items) });
            this.paint();
        } else if (act === 'copy-menu' || this.copying) {
            this.copying = act === 'copy-menu' && !this.copying;
            this.paint();
        }
    };

    private copyFrom(id: number) {
        const p = this.person, from = this.people.find(o => o.id === id);
        if (!p || !from) return;
        this.change(p.id, { items: { ...from.items } });
        this.touched = null;
        this.copying = false;
        this.paint();
        window.notifier?.show(i18n.t('share.copied', { person: p.name, other: from.name }), 'success');
    }

    private async save() {
        const people = this.changed();
        if (!people.length || this.saving) return;
        this.saving = true;
        this.paint();
        const board = this.board;
        try {
            const saved = await apiService.put<Person[]>(`/api/dashboards/${board}/shares`, { people: people.map(p => toSave(this.items, p)) });
            // What was decided while it was being saved is still to save.
            const sent = new Map(people.map(p => [p.id, p]));
            if (board === this.board) {
                this.people = saved.map(s => {
                    const now = this.people.find(p => p.id === s.id);
                    return now && sent.has(s.id) && !samePerson(now, sent.get(s.id)!) ? { ...s, active: now.active, items: now.items } : s;
                });
                this.saved = saved;
            }
            window.notifier?.show(i18n.t('share.saved'), 'success');
            void dashboardStore.fetchDashboards().catch(() => { /* the names in the manager wait for the next reading */ });
        } catch (err) {
            window.notifier?.show(saveErrorMessage(err, (key, params) => i18n.t(key, params)), 'error');
        } finally {
            this.saving = false;
            if (this.hasAttribute('open')) this.paint();
        }
    }

    private readonly onKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || !this.hasAttribute('open') || windowOver()) return;
        if (this.copying) { this.copying = false; this.paint(); } else this.close();
    };

    private readonly onPop = (e: PopStateEvent) => {
        const effect = this.nav.pop(e.state);
        if (effect.kind === 'ignore') return;
        if (effect.kind === 'leave') { this.hide(); return; }
        if (dashboardStore.getState().isEditing) { this.nav.forget(); return; }
        void this.open({ tab: effect.state.tab, sel: effect.state.sel ?? undefined });
    };
}

if (!customElements.get('share-page')) customElements.define('share-page', SharePage);
