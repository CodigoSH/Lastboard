
import { WIDGET_REGISTRY, type WidgetDefinition } from '../../../widgets/registry';
import { catalogue, hasMenu, type Entry } from '../../../widgets/catalogue';
import type { Schema } from '../../../widgets/service/serviceTypes';
import { offeredWidgets, widgetAllowed } from '../../../services/access';
import { escapeHtml } from '../../../services/escape';
import { i18n } from '../../../services/i18n';
import { isEnter } from '../../../services/imeKeys';
import { lettersForLostLogos } from '../../../services/serviceLogo';
import { serviceSchemas } from '../../../services/serviceWidgets';
import { userStore } from '../../../store/userStore';
import { adoptSharedStyles } from '../../../services/sharedStyles';
import { addWidgetTemplate, listHtml, type Look } from './AddWidgetModal.template';
import css from './AddWidgetModal.css' with { type: 'text' };

/** What the window says was chosen: the widget, and what it starts with when it is a service. */
export interface WidgetSelected { widget: WidgetDefinition; content?: { service: string; title: string; icon: string } }

const t = (key: string, params?: Record<string, string>) => i18n.t(key, params);

/** How long the window waits for the services before it opens without them, to be filled when they come. */
const PATIENCE_MS = 400;

class AddWidgetModal extends HTMLElement {
    private dialog: HTMLDialogElement | null = null;
    private entries: Entry[] = [];
    private look: Look = { query: '', category: 'all', menu: false };
    private opening = false;

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        adoptSharedStyles(this.shadowRoot);
        lettersForLostLogos(this.shadowRoot!);
    }

    async open() {
        if (this.opening || this.dialog?.open) return;
        this.opening = true;
        this.look = { query: '', category: 'all', menu: false };
        let services: Schema[] | undefined;
        let failed = false;
        const asked = widgetAllowed(userStore.getUser(), 'service')
            ? serviceSchemas().then(list => { services = list; }, () => { failed = true; }) : Promise.resolve();
        await Promise.race([asked, new Promise(done => setTimeout(done, PATIENCE_MS))]);
        this.opening = false;
        this.draw(services ?? []);
        if (services || failed) this.say(failed ? t('widget.service.none') : '');
        else void asked.then(() => {
            if (!this.dialog?.open) return;
            if (services) this.draw(services); else this.say(t('widget.service.none'));
        });
    }

    close() {
        this.dialog?.close();
    }

    /** The window with these services, as it was if it is already open. */
    private draw(services: Schema[]) {
        const root = this.shadowRoot!;
        this.entries = catalogue(offeredWidgets(userStore.getUser(), WIDGET_REGISTRY), services, t);
        this.look.menu = hasMenu(this.entries);
        root.innerHTML = addWidgetTemplate(css, this.entries, this.look.menu, t);
        this.dialog = root.querySelector('dialog');
        const input = root.getElementById('search') as HTMLInputElement;
        input.value = this.look.query;
        input.addEventListener('input', () => { this.look.query = input.value; this.list(); });
        input.addEventListener('keydown', e => {
            if (isEnter(e)) root.querySelector<HTMLElement>('.card.first')?.click();
        });
        root.getElementById('close-btn')!.addEventListener('click', () => this.close());
        root.querySelector('.menu')?.addEventListener('click', e => {
            const category = (e.target as HTMLElement).closest<HTMLElement>('[data-category]')?.dataset.category;
            if (!category) return;
            input.value = '';
            this.look = { ...this.look, query: '', category };
            this.list();
        });
        const list = root.getElementById('list')!;
        list.addEventListener('click', e => {
            const id = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id;
            const entry = this.entries.find(x => x.id === id);
            if (entry) this.choose(entry);
        });
        // With a menu the cards have only a name, and what the one pointed at shows is said at the foot.
        for (const on of ['pointerover', 'focusin']) list.addEventListener(on, e => this.point(e.target as HTMLElement));
        for (const off of ['pointerleave', 'focusout']) list.addEventListener(off, () => this.point(null));
        this.list();
        this.dialog!.showModal();
        // It does not change its size with what a search leaves.
        if (!this.look.menu) this.dialog!.style.height = `${this.dialog!.offsetHeight}px`;
    }

    private list() {
        const root = this.shadowRoot!;
        const list = root.getElementById('list')!;
        const searching = !!this.look.query.trim();
        list.innerHTML = listHtml(this.entries, this.look, t);
        list.scrollTop = 0;
        root.querySelectorAll<HTMLElement>('.menu button').forEach(b => b.setAttribute('aria-pressed', String(!searching && b.dataset.category === this.look.category)));
        root.querySelector<HTMLElement>('.foot .link')!.hidden = !list.querySelector('.card');
        this.point(null);
    }

    private point(target: HTMLElement | null) {
        const id = target?.closest<HTMLElement>('.card')?.dataset.id;
        const entry = this.look.menu ? this.entries.find(x => x.id === id) : undefined;
        if (entry) this.shadowRoot!.getElementById('hint')!.innerHTML = `<b>${escapeHtml(entry.name)}</b> ${escapeHtml(entry.about)}`;
        else this.say(this.shadowRoot!.querySelector('.card.first') ? t('widget.add.enter') : '');
    }

    private say(text: string) {
        this.shadowRoot!.getElementById('hint')!.textContent = text;
    }

    private choose({ widget, service }: Entry) {
        const detail: WidgetSelected = { widget, ...(service && { content: { service: service.id, title: service.name, icon: service.icon } }) };
        this.dispatchEvent(new CustomEvent('widget-selected', { detail, bubbles: true, composed: true }));
        this.close();
    }
}

customElements.define('add-widget-modal', AddWidgetModal);
