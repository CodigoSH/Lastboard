import { skippedTime } from '../../../widgets/core/clockViews';


import { dashboardStore } from '../../../store/dashboardStore';
import { GridItem } from '../../../types';
import { i18n } from '../../../services/i18n';
import { saveErrorMessage } from '../../../services/saveError';
import { escapeHtml as esc } from '../../../services/escape';
import { cityPlace, clockTimezone, searchCities, type City } from '../../../services/cityGeocoder';
import { isSupportedTimeZone } from '../../../services/timeZone';
import { clockCountdown, clockZones, MAX_ZONES, type ClockZone } from '../../../widgets/core/clockView';
import { MAX_PLACES, storePlaces, weatherPlaces, type WeatherPlace } from '../../../services/weatherPlaces';
import { MONITOR_PARTS } from '../../../widgets/core/monitorView';
import { RAIN_UNITS, shownFrom, TEMP_UNITS, unitsFrom, WEATHER_PARTS, WIND_UNITS } from '../../../widgets/core/weatherView';
import { apiService } from '../../../services/apiService';
import { eventBus, EVENTS } from '../../../services/EventBus';
import '../Select/Select';
import type { AppSelect } from '../Select/Select';
import '../ColorPicker/ColorPicker';
import css from './WidgetConfigModal.css' with { type: 'text' };
import lookCss from './look.css' with { type: 'text' };
import { adoptSharedStyles } from '../../../services/sharedStyles';
import { WidgetContentHelper } from '../../../services/widgetContentHelper';
import { initLookForm, lookActionsTemplate, lookFormTemplate, lookSideTemplate, chooseFace } from './LookForm';
import { checkOnBoard, whyNot } from './sizeOnBoard';
import { applyItemSize } from '../../../services/applyItemSize';
import { askFirst } from '../../../services/askFirst';
import type { Cells } from '../../../services/previewSize';
import { widgetTitleField } from './WidgetConfigModal.template';
import { itemPreview } from './itemLook';
import { PLAIN_LOOK, readLook, writeLook, type Look } from '../../../services/widgetLook';
import { METRICS, TELEMETRY_PARTS } from '../../../widgets/core/telemetryView';
import { PLAIN_FORMS, SHOW_FORMS, zoneRows, sectionForm } from './WidgetConfigModal.forms.template';
import { setupPasswordToggles } from '../../../services/passwordToggle';
import { cleanWidgetTitle, widgetTakesPill } from '../../../services/widgetTitle';
import { bindRadioKeys } from '../../../services/radioKeys';
import { bindRowReorder } from '../../../services/rowReorder';
import { arrangeBy, mergeOrder } from '../../../services/rowOrder';
import { containerKey, entryOf, inChosenOrder, isShown, settleOrder, settleRows, type ContainerRow } from '../../../services/dockerContainers';
import { MARKDOWN_PARTS, NOTE_FONT_SIZES, NOTE_TOOLBARS, noteFontSize, noteToolbar, toolbarFolded } from '../../../widgets/shell/noteFrame';
import { DEFAULT_TELEMETRY_INTERVAL, TELEMETRY_INTERVALS, telemetryInterval } from '../../../widgets/core/telemetryInterval';
import { loadProxmox, type PxHost } from '../../../services/proxmoxApi';
import { containersArranged, DOCKER_OFF, DOCKER_PARTS } from '../../../services/dockerWidget';
import { PROXMOX_OFF, PROXMOX_PARTS } from '../../../services/proxmoxWidget';
import { infraStored } from '../../../widgets/shell/infraView';
import { arrangedIds, guestKey, hasChosenOrder, inGuestOrder, isGuestShown, settleGuestOrder, settleGuests, type GuestRow } from '../../../services/proxmoxGuests';
import { listWidgetSecrets, saveWidgetSecrets } from '../../../services/widgetSecrets';
import { secretsPatch, secretsSave, SECRET_AGAIN, type SecretsSave } from '../../../services/secretField';
import { fetchDockerSettings, hostIdsToStore, type AccountDockerHost } from '../../../services/dockerHosts';
import { testRemoteStats } from '../../../services/remoteStats';
import { telemetrySources } from '../../../services/access';
import { userStore } from '../../../store/userStore';
import { remoteKeep, telemetrySource } from '../../../widgets/core/remoteTelemetry';
import { isEnter } from '../../../services/imeKeys';
import { saveNoteSettings } from '../../../widgets/core/boardNoteIO';
import { initApiForm, initApiSecrets, readApiForm } from './ApiForm';
import { initServiceForm, readServiceForm, serviceConnectionTemplate, serviceShowTemplate } from './ServiceForm';
import {
    applySourceVisibility, describeTest, readSourceSettings, savedSecretBoxes, secretChanges,
    showSavedSecrets, sourceOptions, wireSecretBoxes,
} from './TelemetrySourceForm';
import {
    type DockerContainer,
    type DockerHost,
    containerName,
    fetchContainers,
    hostErrorKey,
    fetchAgentVersion,
    shortId,
} from '../../../services/dockerShared';
import { foldText } from '../../../services/foldText';

const DRAG_HANDLE = `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></svg>`;

class WidgetConfigModal extends HTMLElement {
    private dialog: HTMLDialogElement | null = null;
    private currentItem: GridItem | null = null;
    /** Which host's containers the Docker form is showing. */
    private _dockerSelectedHost = '';
    /** Which hypervisor's machines the Proxmox list is showing. */
    private _pxSelectedHost = '';
    /** The city picked from the clock's list during this edit. */
    private _clockPicked: City | null = null;
    private _fresh: number | null = null;
    /** The last city picked in this edit, clock or weather: a title still named after it follows the next one. */
    private _pickedCity = '';
    /** The clock's other zones, as this edit has them. */
    private _clockZones: ClockZone[] = [];
    /** The weather widget's places, as this edit has them: the first is the one it shows until another is chosen. */
    private _weatherPlaces: WeatherPlace[] = [];
    /** How a widget's tile looks, as it was and as its tab has it now. A section keeps the two above. */
    private _look: Look = { ...PLAIN_LOOK };
    private _lookForm: ReturnType<typeof initLookForm> | null = null;
    private _redraw = 0;
    private _widgetTitle: string = '';
    /** What the widget on screen keeps secret is not known yet, so it cannot be saved. */
    private _savedUnknown = false;
    /** Which opening of the window this is: what waits on something checks it is still on the same one. */
    private _opening = 0;


    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        adoptSharedStyles(this.shadowRoot);
        setupPasswordToggles(this.shadowRoot!);
        bindRadioKeys(this.shadowRoot!);
    }

    connectedCallback() {
        this.render();
        this.setupEventListeners(); // Initial setup
    }

    /** The account's Docker hosts, as of opening; empty until they arrive. */
    private _dockerAccount: AccountDockerHost[] = [];
    private _dockerAccountLoaded = false;
    private _dockerAccountFailed = false;
    /** The hosts this widget shows. Kept here so redrawing the form does not undo a tick. */
    private _dockerTicked = new Set<string>();

    /** `fresh` is a widget added a moment ago for this window to set up: left unsaved, it goes again. */
    open(item: GridItem, fresh = false) {
        this._fresh = fresh ? item.id : null;
        this._opening++;
        this.currentItem = item;
        this._dockerAccount = [];
        this._dockerAccountLoaded = false;
        this._dockerAccountFailed = false;
        this._dockerTicked = new Set();
        // Each widget starts on its own active host, not on whatever was
        // selected the last time this dialog was open for another one.
        this._dockerSelectedHost = '';
        // A city picked in an earlier edit, or an edit that was cancelled, is not
        // this clock's.
        this._clockPicked = null;
        this._pickedCity = '';

        // Init Appearance State
        let content: any = {};
        try {
            content = typeof item.content === 'string' ? JSON.parse(item.content) : item.content;
        } catch (e) {
            console.error('Failed to parse content', e);
        }
        this._look = readLook(content);
        this._widgetTitle = cleanWidgetTitle(content.title);

        this.render();

        // Re-bind listeners after render
        this.setupEventListeners();

        // Pick the tab before showing, so the modal is laid out once instead of
        // being reflowed while already on screen.
        this.switchTab('general');

        if (this.dialog) this.dialog.showModal();

        if (content?.widgetId === 'docker') this.loadDockerAccount(item, content);
    }

    /**
     * Reads the account's hosts, which the widget only chooses among, and draws
     * the form again with them. Asked fresh: the list was just edited in
     * Preferences as often as not.
     */
    private async loadDockerAccount(item: GridItem, content: any) {
        try {
            const settings = await fetchDockerSettings(true);
            if (this.currentItem !== item) return;
            this._dockerAccount = settings.hosts;
            const pickable = settings.hosts.filter(h => h.enabled && h.usable).map(h => h.id);
            const chosen: string[] = Array.isArray(content.hostIds) ? content.hostIds : [];
            this._dockerTicked = new Set(chosen.length ? pickable.filter(id => chosen.includes(id)) : pickable);
            this._dockerAccountLoaded = true;
            this.refreshDockerContent();
        } catch {
            // Nothing to choose among. The form says so, and a save leaves hostIds as it was.
            if (this.currentItem !== item) return;
            this._dockerAccountFailed = true;
            this.refreshDockerContent();
        }
    }


    close() {
        const abandoned = this._fresh;
        this._fresh = null;
        if (this.dialog) this.dialog.close();
        this._opening++;
        this.currentItem = null;
        if (abandoned !== null) {
            dashboardStore.deleteItem(abandoned).catch(err => window.notifier?.show(saveErrorMessage(err, (key, params) => i18n.t(key, params)), 'error'));
        }
    }

    private setupEventListeners() {
        if (!this.shadowRoot) return;

        // Tab Switching
        this.shadowRoot.querySelectorAll('.tab-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                const tabName = (e.currentTarget as HTMLElement).dataset.tab;
                if (tabName) this.switchTab(tabName);
            });
        });

        // Close button
        this.shadowRoot.getElementById('close-btn')?.addEventListener('click', () => this.close());

        // Save button
        this.shadowRoot.getElementById('save-btn')?.addEventListener('click', () => this.save());

        this._lookForm = null;
        if (this.currentItem?.type === 'widget') {
            const { widgetId } = WidgetContentHelper.parse(this.currentItem.content);
            this._lookForm = initLookForm(this.shadowRoot, this.currentItem.id, widgetId, this._look, () => this.draftContent());
        } else if (this.currentItem?.type === 'section') {
            this._lookForm = initLookForm(this.shadowRoot, this.currentItem.id, 'section', this._look,
                () => undefined, host => itemPreview(host, 'section', () => this.sectionDraft()));
        }
        if (this._lookForm) {
            // The dialog is made anew each time the form is, so these go with it. A row dragged or a button
            // pressed changes the form without an input event.
            const dialog = this.shadowRoot.getElementById('modal');
            for (const type of ['input', 'change', 'click', 'pointerup']) dialog?.addEventListener(type, this.redrawPreview);
        }

        // Widget-specific bindings
        if (this.currentItem) {
            const content = typeof this.currentItem.content === 'string'
                ? JSON.parse(this.currentItem.content)
                : this.currentItem.content;
            const widgetId = content.widgetId;

            if (widgetId === 'clock') {
                this.shadowRoot.getElementById('clock-search-btn')?.addEventListener('click', () => void this.searchClockCity());
                // Typing after picking a city means the picked place no longer
                // belongs to what is in the box.
                this.shadowRoot.getElementById('clock-city')?.addEventListener('input', () => { this._clockPicked = null; });
                this._clockZones = clockZones(content.zones);
                this.drawZones();
                this.shadowRoot.getElementById('clock-zone-search-btn')?.addEventListener('click', () => void this.searchZone());
                this.shadowRoot.getElementById('clock-zones')?.addEventListener('click', e => {
                    const button = (e.target as HTMLElement | null)?.closest?.('.zone-remove') as HTMLElement | null;
                    if (!button) return;
                    // Where the row stands now, after any dragging, is the zone it names.
                    const row = button.closest<HTMLElement>('.zone-row')!;
                    const at = [...row.parentElement!.children].indexOf(row);
                    this.takeZoneOrder();
                    this._clockZones.splice(at, 1);
                    this.drawZones();
                });
            } else if (widgetId === 'service') {
                initServiceForm(this.shadowRoot, this.currentItem!.id, content);
            } else if (widgetId === 'weather') {
                const weatherSearchBtn = this.shadowRoot.getElementById('weather-search-btn');
                if (weatherSearchBtn) {
                    weatherSearchBtn.addEventListener('click', () => this.searchWeatherCity());
                }
                this._weatherPlaces = weatherPlaces(content);
                this.drawPlaces();
                this.shadowRoot.getElementById('weather-places')?.addEventListener('click', e => {
                    const button = (e.target as HTMLElement | null)?.closest?.('.zone-remove') as HTMLElement | null;
                    if (!button) return;
                    const row = button.closest<HTMLElement>('.zone-row')!;
                    const at = [...row.parentElement!.children].indexOf(row);
                    this.takePlaceOrder();
                    const before = this._weatherPlaces[0]?.city ?? '';
                    this._weatherPlaces.splice(at, 1);
                    this.followFirstPlace(before);
                    this.drawPlaces();
                });

                // Stepper
                const daysInput = this.shadowRoot.getElementById('weather-days') as HTMLInputElement;
                const decBtn = this.shadowRoot.getElementById('weather-days-dec');
                const incBtn = this.shadowRoot.getElementById('weather-days-inc');
                if (daysInput && decBtn && incBtn) {
                    decBtn.addEventListener('click', () => {
                        const v = parseInt(daysInput.value) || 1;
                        if (v > 1) daysInput.value = String(v - 1);
                    });
                    incBtn.addEventListener('click', () => {
                        const v = parseInt(daysInput.value) || 1;
                        if (v < 6) daysInput.value = String(v + 1);
                    });
                }
            } else if (widgetId === 'telemetry') {
                // The last of the three that is on does not go off.
                const boxes = METRICS.map(m => this.shadowRoot!.getElementById(`metric-${m}`) as HTMLInputElement);
                for (const box of boxes) box.addEventListener('change', () => { if (!boxes.some(b => b.checked)) box.checked = true; });
            } else if (widgetId === 'proxmox') {
                this.setupProxmoxEvents(content);
            } else if (widgetId === 'monitor') {
                this.setupMonitorEvents(content);
            } else if (widgetId === 'docker') {
                this.setupDockerEvents();
            } else if (widgetId === 'api') {
                initApiForm(this.shadowRoot, content, { convert: (service, name) => void this.convertToService(service, name) });
            }
        }
    }

    private switchTab(tabName: string) {
        if (!this.shadowRoot) return;

        // Update Buttons
        this.shadowRoot.querySelectorAll('.tab-btn').forEach(btn => {
            btn.classList.toggle('active', (btn as HTMLElement).dataset.tab === tabName);
        });

        // Update Content
        this.shadowRoot.querySelectorAll('.tab-content').forEach(content => {
            content.classList.toggle('active', content.id === `tab-${tabName}`);
        });

        // Each tab starts at its top: they share what scrolls.
        const body = this.shadowRoot.querySelector('.tab-container > .content');
        if (body) body.scrollTop = 0;

        this._lookForm?.shown();
    }

    /** The preview follows what is written, ticked or chosen on any tab, once the form has taken it in. */
    private redrawPreview = () => {
        clearTimeout(this._redraw);
        this._redraw = window.setTimeout(() => this._lookForm?.redraw(), 0);
    };

    /**
     * Saving reads the open tab's fields into the widget's content, one reader per widget, and writes it
     * once. A reader that cannot finish — a secret that would not save — says so, and nothing is written.
     */
    private async save() {
        if (!this.currentItem || this._savedUnknown) return;
        this._showSaveError('');
        // Nothing is saved, a secret neither, while a figure's limits cannot be kept.
        if (this._lookForm && !this._lookForm.check()) {
            this.switchTab('customization');
            this._lookForm.check();
            return;
        }

        // A day without its time reads as no day at all: said, not dropped.
        const until = this.shadowRoot?.getElementById('clock-countdown-at') as HTMLInputElement | null;
        if (until?.validity?.badInput) {
            const tab = until.closest('.tab-content')?.id.replace('tab-', '');
            if (tab) this.switchTab(tab);
            this._showSaveError(i18n.t('widget.clock.countdown_incomplete'));
            until.focus();
            return;
        }

        // Parse existing content
        const oldContent = typeof this.currentItem.content === 'string'
            ? JSON.parse(this.currentItem.content)
            : this.currentItem.content;

        const widgetId = oldContent.widgetId;
        let newContent = { ...oldContent };
        // The item and everything the window says are taken now: a reader may wait, and by the time it
        // answers this window can be closed or be another item's.
        const item = this.currentItem;
        const opening = this._opening;
        if (item.type === 'section') {
            const titleInput = this.shadowRoot?.getElementById('section-title') as HTMLInputElement;
            newContent.title = titleInput ? titleInput.value : '';
            // Remove name if present (legacy)
            delete newContent.name;
        }

        // Persist Appearance
        writeLook(newContent, this._lookForm?.look() ?? this._look);
        this._writeTitle(newContent);

        // Notepad and Markdown are written in the widget itself, not here: their
        // settings form only points at the Personalize tab. Saving used to read
        // a `#notepad-text` / `#markdown-text` field that this form has never
        // rendered, so `textInput` was always null and the fallback wrote an
        // empty string over the note. Changing a border colour erased what you
        // had written. The text is already in `newContent` — leave it there.
        if (widgetId === 'clock') {
            await this.readClock(newContent, oldContent);
        } else if (widgetId === 'weather') {
            this.readWeather(newContent);
        } else if (widgetId === 'api') {
            if (!await this.readApi(newContent)) return;
        } else if (widgetId === 'service') {
            if (!await this.readService(newContent)) return;
        } else if (widgetId === 'proxmox') {
            this.readProxmox(newContent);
        } else if (widgetId === 'monitor') {
            this.readMonitor(newContent);
        } else if (widgetId === 'docker') {
            this.readDocker(newContent);
        } else if (widgetId === 'notepad' || widgetId === 'markdown') {
            this.readNote(newContent, widgetId);
        } else if (widgetId === 'telemetry') {
            if (!await this.readTelemetry(newContent)) return;
        }

        // The size tried on the preview is the size asked for. The board is looked at as it is now, not as it was
        // when this window opened: another window may have used the room since.
        let resize: Cells | null = null;
        const tried = this._lookForm?.size() ?? null;
        if (tried) {
            const check = checkOnBoard(item.id, tried);
            if (check && !check.ok) {
                // The rest is worth keeping: the size is the only thing left out.
                if (!await askFirst(i18n.t('widget.preview.size'), whyNot(check)!, i18n.t('widget.preview.keep_size'))) return;
            } else if (check) {
                if (check.eject > 0 && !await askFirst(i18n.t('widget.preview.size'),
                    i18n.t('widget.preview.eject_ask', { count: i18n.formatNumber(check.eject) }), i18n.t('widget.preview.eject_confirm'))) return;
                resize = tried;
            }
            // A window closed or turned to another item while it was asked: nothing more is saved from it.
            if (this.currentItem !== item || opening !== this._opening) return;
        }

        // Optimistic / Store update
        try {
            if (widgetId === 'notepad' || widgetId === 'markdown') {
                // The text here is the one from when the window opened.
                await saveNoteSettings(item.id, newContent);
            } else {
                await dashboardStore.updateItem({
                    id: item.id,
                    content: JSON.stringify(newContent),
                });
            }
        } catch (err) {
            if (opening === this._opening) this._showSaveError(saveErrorMessage(err, (key, params) => i18n.t(key, params)));
            return;
        }

        // Saved, it is a widget like any other: closing the window no longer takes it away, even if its size fails.
        if (opening === this._opening) this._fresh = null;

        if (resize) {
            try {
                const { items, gridColumns } = dashboardStore.getState();
                const now = items.find(i => i.id === item.id);
                if (now) await applyItemSize(now, resize, items, gridColumns || 12);
            } catch (err) {
                // What was written stays: only the size did not go through, and the window stays to say so.
                if (opening === this._opening) this._showSaveError(saveErrorMessage(err, (key, params) => i18n.t(key, params)));
                return;
            }
        }

        if (opening === this._opening) {
            this._fresh = null;
            this.close();
        }
    }

    /**
     * Makes this API widget the service's own widget, on the server: it keeps
     * its address, its key, its place and its size. Then the settings are the
     * new widget's.
     */
    private async convertToService(service: string, name: string) {
        const item = this.currentItem;
        if (!item) return;
        const ok = await new Promise<boolean>(resolve => {
            eventBus.emit(EVENTS.SHOW_CONFIRMATION, {
                title: i18n.t('widget.api.convert_title', { name }),
                message: i18n.t('widget.api.convert_text', { name }),
                confirmLabel: i18n.t('widget.api.convert_button'),
                onConfirm: () => resolve(true),
            });
            // A dialog closed without confirming never calls back; let the promise go.
            window.setTimeout(() => resolve(false), 10 * 60_000);
        });
        if (!ok || this.currentItem !== item) return;
        try {
            await apiService.post(`/api/widget/${item.id}/service/convert`, { service });
        } catch (err) {
            this._showSaveError(saveErrorMessage(err, (key, params) => i18n.t(key, params)));
            return;
        }
        await dashboardStore.fetchItems();
        const converted = dashboardStore.getState().items.find(i => i.id === item.id);
        this._fresh = null;
        this.close();
        if (converted) this.open(converted);
    }

    /** The shown/hidden switch for what nobody has chosen. Only the off state is stored, so content that never heard of it means on. */
    private storeShowNew(content: Record<string, any>, id: string): boolean {
        const showNew = (this.shadowRoot?.getElementById(id) as HTMLInputElement | null)?.checked ?? true;
        if (showNew) delete content.showNew; else content.showNew = false;
        return showNew;
    }

    /**
     * What is on and off in a Docker or Proxmox widget, as it is kept, and the link to the page. The switches there
     * were before are read by the form and not kept. Called once the order is settled: a list somebody has arranged
     * starts from another default.
     */
    private storeInfraShown(content: Record<string, any>, prefix: string, parts: readonly string[], off: readonly string[], arranged: boolean): void {
        const boxes = parts.map(p => [p, this.shadowRoot?.getElementById(`${prefix}-${p}`) as HTMLInputElement | null] as const);
        const said = Object.fromEntries(boxes.filter(([, box]) => box).map(([p, box]) => [p, box!.checked]));
        const show = infraStored(said, off, arranged);
        if (show) content.show = show; else delete content.show;
        delete content.showNode;
        delete content.metrics;
        this.storeSeeAll(content);
    }

    private refreshSeconds(id: string, fallback: number): number {
        const select = this.shadowRoot?.getElementById(id) as HTMLSelectElement | null;
        return parseInt(select?.value || '') || fallback;
    }

    /** The letter size, the Notepad's toolbar and the parts shown: the usual choice is stored as nothing. */
    private readNote(newContent: Record<string, any>, widgetId: 'notepad' | 'markdown') {
        const font = noteFontSize((this.shadowRoot?.getElementById('note-font') as HTMLSelectElement | null)?.value);
        if (font === 'medium') delete newContent.fontSize; else newContent.fontSize = font;
        const toolbar = noteToolbar((this.shadowRoot?.getElementById('note-toolbar') as HTMLSelectElement | null)?.value);
        // A browser that folded the bar before this was a setting would read "nothing" as folded.
        const usual = toolbar === 'auto' && !toolbarFolded(this.currentItem!.id);
        if (widgetId !== 'notepad' || usual) delete newContent.toolbar; else newContent.toolbar = toolbar;
        this.storeShown(newContent, 'note-show', MARKDOWN_PARTS);
    }

    /** What the clock's form says, without asking anything of anyone: the zone and the places are the ones already known. */
    private readClockFields(newContent: Record<string, any>, oldContent: Record<string, any>): void {
        const checked = (id: string) => !!(this.shadowRoot?.getElementById(id) as HTMLInputElement | null)?.checked;
        const chosen = (id: string) => (this.shadowRoot?.getElementById(id) as AppSelect | null)?.value ?? '';
        newContent.city = (this.shadowRoot?.getElementById('clock-city') as HTMLInputElement | null)?.value || '';
        newContent.hour12 = checked('clock-12h');
        newContent.showDate = checked('clock-date');
        newContent.showCity = checked('clock-show-city');
        newContent.showSeconds = checked('clock-seconds');
        if (checked('clock-foot')) delete newContent.showFoot; else newContent.showFoot = false;
        if (checked('clock-sun')) newContent.showSun = true; else delete newContent.showSun;
        const dateFormat = chosen('clock-date-format');
        if (dateFormat === 'short' || dateFormat === 'numeric') newContent.date_format = dateFormat; else delete newContent.date_format;
        const face = (this.shadowRoot?.getElementById('clock-face') as HTMLInputElement | null)?.value;
        if (face === 'numbers' || face === 'minimal') newContent.face = face; else delete newContent.face;
        delete newContent.backdrop;
        const countdown = clockCountdown((this.shadowRoot?.getElementById('clock-countdown-at') as HTMLInputElement | null)?.value ?? '',
            checked('clock-countdown-yearly'), oldContent.countdown, Date.now());
        if (countdown) newContent.countdown = countdown; else delete newContent.countdown;
        const elsewhere = this.shadowRoot?.getElementById('clock-countdown-show') as HTMLInputElement | null;
        if (elsewhere && !elsewhere.checked) newContent.showCountdown = false; else delete newContent.showCountdown;
        this.takeZoneOrder();
        if (this._clockZones.length) newContent.zones = this._clockZones; else delete newContent.zones;
        const picked = this._clockPicked;
        if (picked) {
            newContent.timezone = picked.timezone;
            newContent.latitude = picked.latitude;
            newContent.longitude = picked.longitude;
        }
    }

    private async readClock(newContent: Record<string, any>, oldContent: Record<string, any>): Promise<void> {
        const saveBtn = this.shadowRoot?.getElementById('save-btn') as any;
        this.readClockFields(newContent, oldContent);
        const city = newContent.city as string;
        const opening = this._opening;
        const zones = this._clockZones;
        const picked = this._clockPicked;

        // Show loading state
        if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.textContent = i18n.t('general.loading');
        }

        const timezone = await clockTimezone({
            city,
            previousCity: oldContent.city,
            previousTimezone: oldContent.timezone,
            picked: picked?.timezone || null,
            language: i18n.getLocale().code,
        });
        newContent.timezone = timezone;

        // A zone keeps where its city is, for its day and night in the world view: known when it was picked, looked up for one that never said.
        const placed = await Promise.all(zones.map(async z => Number.isFinite(z.latitude) ? z
            : { ...z, ...(await cityPlace(z.city, z.timezone, i18n.getLocale().code) ?? {}) }));
        if (placed.length) newContent.zones = placed; else delete newContent.zones;

        // Where the city is, for its sun: known when it was picked, looked up for a clock that never said.
        let place: { latitude: number; longitude: number } | null = picked;
        if (!place && city === oldContent.city && typeof oldContent.latitude === 'number') place = oldContent as any;
        if (!place && city) place = await cityPlace(city, timezone, i18n.getLocale().code);
        if (place) {
            newContent.latitude = place.latitude;
            newContent.longitude = place.longitude;
        } else {
            delete newContent.latitude;
            delete newContent.longitude;
        }

        // Another opening has its own cities and its own button.
        if (opening !== this._opening) return;
        this._clockZones = placed;
        this._clockPicked = null;

        // Restore button state
        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.textContent = i18n.t('general.save');
        }
    }

    /** The content as Save would write it now, with nothing written and nothing asked: what the preview is drawn from. */
    private draftContent(): Record<string, any> | undefined {
        const root = this.shadowRoot;
        if (!root || this.currentItem?.type !== 'widget') return undefined;
        const saved = typeof this.currentItem.content === 'string' ? JSON.parse(this.currentItem.content) : this.currentItem.content;
        const next = structuredClone(saved) as Record<string, any>;
        const widgetId = saved.widgetId;
        if (widgetId === 'clock') this.readClockFields(next, saved);
        else if (widgetId === 'weather') this.readWeather(next);
        else if (widgetId === 'api') readApiForm(root, next, this._savedHeaderNames());
        else if (widgetId === 'service') Object.assign(next, readServiceForm(root, next as any)?.content);
        else if (widgetId === 'proxmox') this.readProxmox(next);
        else if (widgetId === 'monitor') this.readMonitor(next);
        else if (widgetId === 'docker') this.readDocker(next);
        else if (widgetId === 'notepad' || widgetId === 'markdown') this.readNote(next, widgetId);
        else if (widgetId === 'telemetry') this.readTelemetryFields(next);
        this._writeTitle(next);
        return next;
    }

    /** The section with the title as it is written, and what is inside it. */
    private sectionDraft() {
        const item = this.currentItem;
        if (!item) return null;
        const content = typeof item.content === 'string' ? JSON.parse(item.content) : { ...(item.content as object) };
        const title = this.shadowRoot?.getElementById('section-title') as HTMLInputElement | null;
        if (title) content.title = title.value;
        return {
            item: { ...item, content: JSON.stringify(content) },
            children: dashboardStore.getState().items.filter(i => i.parent_id === item.id),
        };
    }

    /** Keeps only what was turned off, so what a widget learns to show later is on for everyone. */
    private storeShown(newContent: Record<string, any>, prefix: string, parts: readonly string[]): void {
        const hidden = parts.filter(p => (this.shadowRoot?.getElementById(`${prefix}-${p}`) as HTMLInputElement | null)?.checked === false);
        if (hidden.length) newContent.show = Object.fromEntries(hidden.map(p => [p, false])); else delete newContent.show;
    }

    private readWeather(newContent: Record<string, any>): void {
        const forecastInput = this.shadowRoot?.getElementById('weather-forecast') as HTMLInputElement;
        const daysInput = this.shadowRoot?.getElementById('weather-days') as HTMLInputElement;

        this.takePlaceOrder();
        storePlaces(newContent, this._weatherPlaces);
        newContent.showForecast = forecastInput?.checked || false;
        const root = this.shadowRoot!;
        const checked = Object.fromEntries(WEATHER_PARTS.map(p => [p, (root.getElementById(`weather-show-${p}`) as HTMLInputElement | null)?.checked]));
        const show = shownFrom(checked);
        if (show) newContent.show = show; else delete newContent.show;
        const chosen = (k: string) => (root.getElementById(`weather-unit-${k}`) as AppSelect | null)?.value;
        const units = unitsFrom({ temp: chosen('temp'), wind: chosen('wind'), rain: chosen('rain') });
        if (units) newContent.units = units; else delete newContent.units;
        if ((root.getElementById('weather-air-index') as AppSelect | null)?.value === 'us') newContent.air_index = 'us'; else delete newContent.air_index;
        newContent.forecastDays = parseInt(daysInput?.value) || 5;
        delete newContent.unit;
    }

    /** False when a secret would not save: the form stays open and nothing is written. */
    private async readApi(newContent: Record<string, any>): Promise<boolean> {
        return this._saveSecrets(readApiForm(this.shadowRoot!, newContent, this._savedHeaderNames()));
    }

    /** False when there is nothing to save yet (no service chosen) or a secret would not save. */
    private async readService(newContent: Record<string, any>): Promise<boolean> {
        if (!this.shadowRoot) return false;
        const read = readServiceForm(this.shadowRoot, newContent as any);
        if (!read) {
            this._showSaveError(i18n.t('widget.service.choose'));
            return false;
        }
        if (!await this._saveSecrets(read.secrets)) return false;
        Object.assign(newContent, read.content);
        return true;
    }

    /** False when the secrets would not save, with the reason on screen. */
    private async _saveSecrets(request: SecretsSave | null): Promise<boolean> {
        if (!request) return true;
        try {
            await saveWidgetSecrets(this.currentItem!.id, request);
            return true;
        } catch (e) {
            const key = String((e as Error)?.message || '').trim();
            this._showSaveError(i18n.t(key === SECRET_AGAIN ? SECRET_AGAIN : 'general.error'));
            return false;
        }
    }

    private _showSaveError(message: string): void {
        const line = this.shadowRoot?.getElementById('save-error');
        if (!line) return;
        line.textContent = message;
        line.hidden = !message;
    }

    private readProxmox(newContent: Record<string, any>): void {
        newContent.refreshSec = this.refreshSeconds('proxmox-refresh', 30);

        // Machines nobody has chosen: shown unless this is switched off.
        const showNew = this.storeShowNew(newContent, 'proxmox-show-new');

        const rows: GuestRow[] = Array.from(this.shadowRoot?.querySelectorAll<HTMLElement>('.px-machine-row') || [])
            .filter(row => row.dataset.key)
            .map(row => ({
                key: row.dataset.key!,
                visible: row.querySelector<HTMLInputElement>('.px-machine')?.checked ?? true,
                label: row.querySelector<HTMLInputElement>('.docker-label')?.value.trim() || '',
            }));
        const cfg = settleGuests(newContent.guestConfig, rows, showNew);
        if (Object.keys(cfg).length) newContent.guestConfig = cfg; else delete newContent.guestConfig;

        // The order each hypervisor's machines were arranged in is the order of its rows.
        const shown: Record<string, string[]> = {};
        this.shadowRoot?.querySelectorAll<HTMLElement>('.px-host-group').forEach(group => {
            if (!group.dataset.hostId) return;
            const ids = Array.from(group.querySelectorAll<HTMLElement>('.px-machine-row'))
                .map(row => row.dataset.id || '').filter(Boolean);
            shown[group.dataset.hostId] = arrangedIds(
                ids, (group.dataset.natural || '').split(',').filter(Boolean), newContent.guestOrder?.[group.dataset.hostId]);
        });
        const order = settleGuestOrder(newContent.guestOrder, shown);
        if (order) newContent.guestOrder = order; else delete newContent.guestOrder;
        this.storeInfraShown(newContent, 'proxmox-show', PROXMOX_PARTS, PROXMOX_OFF, hasChosenOrder(newContent));
    }

    private readMonitor(newContent: Record<string, any>): void {
        // An empty selection means "every monitored service", which is also
        // what a fresh widget starts with — so it keeps working when the
        // user adds services later without reopening this screen.
        const checked = Array.from(
            this.shadowRoot?.querySelectorAll<HTMLInputElement>('.monitor-service:checked') || []
        ).map(cb => parseInt(cb.dataset.id || '0', 10)).filter(id => id > 0);
        const total = this.shadowRoot?.querySelectorAll('.monitor-service').length || 0;
        // No rows is a list still on its way, one that failed or one with
        // nothing in it: nothing was chosen here, so what was stays.
        if (total) newContent.items = (checked.length === total) ? [] : checked;

        // The arrangement is kept apart from the selection, so arranging
        // "everything" does not turn it into a list that stops taking new
        // services. With no rows it is left as it was too.
        const arranged = Array.from(this.shadowRoot?.querySelectorAll<HTMLElement>('.monitor-service-item') || [])
            .map(row => parseInt(row.dataset.id || '0', 10)).filter(id => id > 0);
        if (arranged.length) newContent.itemOrder = mergeOrder(arranged, newContent.itemOrder);

        // An earlier beta kept an icon and a name per service here; neither is set from this screen any more.
        delete newContent.itemConfig;
        this.storeSeeAll(newContent);
        delete newContent.metrics;
        // Each average has its own switch now; the one they shared is read by the form and not kept.
        delete newContent.showNode;
        this.storeShown(newContent, 'monitor-show', MONITOR_PARTS);

        newContent.refreshSec = this.refreshSeconds('monitor-refresh', 60);
    }

    private readDocker(newContent: Record<string, any>): void {
        newContent.refreshSec = this.refreshSeconds('docker-refresh', 60);

        // Containers nobody has chosen: shown unless this is switched off.
        const showNew = this.storeShowNew(newContent, 'docker-show-new');

        const rows: ContainerRow[] = Array.from(this.shadowRoot?.querySelectorAll<HTMLElement>('.docker-container-row') || [])
            .filter(row => row.dataset.key)
            .map(row => ({
                key: row.dataset.key!,
                sid: row.dataset.sid || '',
                visible: row.querySelector<HTMLInputElement>('.docker-container')?.checked ?? true,
                label: row.querySelector<HTMLInputElement>('.docker-label')?.value.trim() || '',
            }));
        const cfg = settleRows(newContent.containerConfig, rows, showNew);

        // The order each host's containers were arranged in is the order of its rows.
        const shown: Record<string, string[]> = {};
        this.shadowRoot?.querySelectorAll<HTMLElement>('.docker-host-group').forEach(group => {
            if (!group.dataset.hostId) return;
            shown[group.dataset.hostId] = Array.from(group.querySelectorAll<HTMLElement>('.docker-container-row'))
                .map(row => row.dataset.name || '').filter(Boolean);
        });
        const order = settleOrder(newContent.containerOrder, shown);
        if (order) newContent.containerOrder = order; else delete newContent.containerOrder;
        this.storeInfraShown(newContent, 'docker-show', DOCKER_PARTS, DOCKER_OFF, containersArranged(newContent));

        newContent.containerConfig = cfg;

        // Hosts are the account's. The widget keeps only which of them it
        // shows, and nothing at all when it shows every one — so a host
        // added later appears here too.
        delete newContent.hosts;
        if (this._dockerAccountLoaded) {
            const ids = hostIdsToStore(this._dockerAccount, [...this._dockerTicked]);
            if (ids) newContent.hostIds = ids; else delete newContent.hostIds;
        }
    }

    private readTelemetryFields(newContent: Record<string, any>): ReturnType<typeof readSourceSettings> {
        for (const k of ['source', 'url', 'username', 'header_name', 'cpu_path', 'ram_path', 'ram_used_path', 'ram_total_path', 'temp_path', 'link']) delete newContent[k];
        const root = this.shadowRoot!;
        const settings = readSourceSettings(root);
        Object.assign(newContent, settings);
        const intervalInput = root.getElementById('telemetry-interval') as HTMLSelectElement;
        newContent.interval = intervalInput ? telemetryInterval(intervalInput.value) : DEFAULT_TELEMETRY_INTERVAL;
        const on = (id: string) => !!(root.getElementById(id) as HTMLInputElement | null)?.checked;
        newContent.metrics = METRICS.filter(m => on(`metric-${m}`));
        newContent.show = Object.fromEntries(TELEMETRY_PARTS.map(p => [p, on(`telemetry-show-${p}`)]));
        return settings;
    }

    /** False when a secret would not save and nothing is to be written. */
    private async readTelemetry(newContent: Record<string, any>): Promise<boolean> {
        const settings = this.readTelemetryFields(newContent);
        const root = this.shadowRoot!;
        const changes = secretChanges(root);
        const keep = remoteKeep(settings, changes, savedSecretBoxes(root));
        return this._saveSecrets(secretsSave(secretsPatch(changes), keep, settings.url || ''));
    }

    /** A widget offers a title; a section has its own field and nothing else does. */
    private _titleForForm(): string | null {
        return this._takesPill() ? this._widgetTitle : null;
    }

    private _takesPill(): boolean {
        if (this.currentItem?.type !== 'widget') return false;
        const c = typeof this.currentItem.content === 'string' ? JSON.parse(this.currentItem.content) : this.currentItem.content;
        return widgetTakesPill(c?.widgetId);
    }

    /** Writes the title the person typed, or removes it: no name, no pill. */
    private _writeTitle(content: any) {
        if (!this._takesPill()) return;
        const input = this.shadowRoot?.getElementById('widget-title') as HTMLInputElement | null;
        const title = cleanWidgetTitle(input ? input.value : this._widgetTitle);
        if (title) content.title = title; else delete content.title;
    }

    render() {
        if (!this.shadowRoot) return;

        // Parse content to pre-fill
        let content: any = {};
        let widgetId = '';
        if (this.currentItem) {
            content = typeof this.currentItem.content === 'string'
                ? JSON.parse(this.currentItem.content)
                : this.currentItem.content;
            widgetId = content.widgetId;
        }


        const renderForm = (): { general: string; customization: string; show?: string } => {
            if (!this.currentItem) return { general: '', customization: '' };
            const appearance = () => lookFormTemplate(widgetId);

            const plain = PLAIN_FORMS.get(widgetId);
            if (plain) return { general: plain(content), show: SHOW_FORMS.get(widgetId)?.(content), customization: appearance() };
            if (this.currentItem.type === 'section') return { general: sectionForm(content), customization: lookFormTemplate('section') };
            if (widgetId === 'proxmox') return this.renderProxmoxForm(content);
            if (widgetId === 'monitor') return this.renderMonitorForm(content);
            if (widgetId === 'docker') return this.renderDockerForm(content);
            if (widgetId === 'service') return { general: serviceConnectionTemplate(), show: serviceShowTemplate(), customization: appearance() };
            return { general: `<p>${i18n.t('widget.config.no_config')}</p>`, customization: '' };
        };


        const formData = renderForm();
        // A widget or a section has its preview beside the form on every tab.
        const isSection = this.currentItem?.type === 'section';
        const side = (this.currentItem?.type === 'widget' || isSection) && formData.customization !== '';

        this.shadowRoot.innerHTML = `
            <style>${css}${lookCss}</style>
            <dialog class="dialog-base${side ? ' dialog--side' : ''}" id="modal" aria-label="${i18n.t('widget.add_title') || 'Widget'}">
                <div class="modal-header">
                    <div class="integrated-tabs">
                        <button class="tab-btn active" data-tab="general">${widgetId === 'service' ? i18n.t('widget.service.tab_connection') : i18n.t('general.general')}</button>
                        ${formData.show !== undefined ? `<button class="tab-btn" data-tab="show">${i18n.t('widget.service.tab_show')}</button>` : ''}
                        <button class="tab-btn" data-tab="customization">${i18n.t('general.customization')}</button>
                    </div>
                    <button class="modal-close" id="close-btn" aria-label="${i18n.t('general.close')}">
                        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
                    </button>
                </div>
                
                <div class="tab-container">
                    <div class="content">
                         <!-- TAB: GENERAL -->
                        <div id="tab-general" class="tab-content active">
                            ${widgetTitleField(this._titleForForm())}${formData.general}
                        </div>

                        ${formData.show !== undefined ? `<div id="tab-show" class="tab-content">${formData.show}</div>` : ''}

                         <!-- TAB: CUSTOMIZATION -->
                        <div id="tab-customization" class="tab-content">
                            ${formData.customization}
                        </div>
                    </div>
                </div>
                ${side ? `<div class="side">${lookSideTemplate()}</div>` : ''}

                <p class="save-error" id="save-error" role="alert" hidden></p>

                <div class="actions">
                    ${side ? lookActionsTemplate() : ''}
                    ${(['clock', 'telemetry', 'weather', 'notepad', 'markdown', 'docker', 'api', 'monitor', 'proxmox', 'service'].includes(widgetId) || this.currentItem?.type === 'section') ? `<app-button variant="primary" id="save-btn">${i18n.t(side ? 'general.save_short' : 'general.save')}</app-button>` : ''}
                </div>
            </dialog>
        `;

        this.dialog = this.shadowRoot.querySelector('dialog');

        this.initTelemetrySource();
        this.initApiSecrets();
        this.initCountdownCheck();
        // Escape closes the window the way its button does.
        if (this.dialog) this.dialog.oncancel = () => this.close();

        // Init Selects (if any in DOM)
        const fontSel = this.shadowRoot.getElementById('note-font') as AppSelect | null;
        if (fontSel) fontSel.options = NOTE_FONT_SIZES.map(v => ({ value: v, label: i18n.t(`widget.note.font_${v}`) }));
        const barSel = this.shadowRoot.getElementById('note-toolbar') as AppSelect | null;
        if (barSel) {
            barSel.options = NOTE_TOOLBARS.map(v => ({ value: v, label: i18n.t(`widget.note.toolbar_${v}`) }));
            barSel.value = noteToolbar(content.toolbar, toolbarFolded(this.currentItem!.id));
        }
        const dateSel = this.shadowRoot.getElementById('clock-date-format') as AppSelect | null;
        if (dateSel) dateSel.options = (['', 'short', 'numeric'] as const).map(v => ({ value: v, label: i18n.t(`widget.clock.date_${v || 'long'}`) }));
        chooseFace(this.shadowRoot, content.face === 'numbers' || content.face === 'minimal' ? content.face : '');
        const airSel = this.shadowRoot.getElementById('weather-air-index') as AppSelect | null;
        if (airSel) airSel.options = (['eu', 'us'] as const).map(v => ({ value: v, label: i18n.t(`widget.weather.air_${v}`) }));
        for (const [k, list] of [['temp', TEMP_UNITS], ['wind', WIND_UNITS], ['rain', RAIN_UNITS]] as const) {
            const sel = this.shadowRoot.getElementById(`weather-unit-${k}`) as AppSelect | null;
            if (sel) sel.options = [{ value: '', label: i18n.t('widget.weather.unit_account') }, ...list.map(v => ({ value: v, label: i18n.t(`widget.weather.unit_${v}`) }))];
        }
        const telSelect = this.shadowRoot.getElementById('telemetry-interval') as AppSelect | null;
        if (telSelect) {
            telSelect.options = TELEMETRY_INTERVALS.map(ms => ({
                value: String(ms),
                label: i18n.formatDuration(ms / 1000),
            }));
        }
    }

    /** Says so when the time typed for the countdown does not happen that day where the clock is. */
    private initCountdownCheck() {
        const at = this.shadowRoot?.getElementById('clock-countdown-at') as HTMLInputElement | null;
        const note = this.shadowRoot?.getElementById('clock-countdown-skipped');
        if (!at || !note || !this.currentItem) return;
        const content = typeof this.currentItem.content === 'string' ? JSON.parse(this.currentItem.content) : this.currentItem.content;
        const check = () => {
            const instead = skippedTime(at.value, this._clockPicked?.timezone ?? content?.timezone);
            note.hidden = !instead;
            note.textContent = instead ? i18n.t('widget.clock.countdown_skipped', { time: instead }) : '';
        };
        at.addEventListener('input', check);
        check();
    }

    /**
     * Shows which of the API widget's credentials are saved, as dots, and lets the first key replace them.
     * The widget cannot be saved until that is known.
     */
    private initApiSecrets() {
        this._savedUnknown = false;
        if (this.shadowRoot && this.currentItem) {
            initApiSecrets(this.shadowRoot, this.currentItem.id, { hold: held => this._holdSave(held), error: message => this._showSaveError(message) });
        }
    }

    /** Turns Save off, or back on: while it is off nothing is saved, by the button or otherwise. */
    private _holdSave(held: boolean): void {
        this._savedUnknown = held;
        this.shadowRoot?.getElementById('save-btn')?.toggleAttribute('disabled', held);
    }

    private _savedHeaderNames(): string[] {
        const c = typeof this.currentItem?.content === 'string' ? JSON.parse(this.currentItem.content) : this.currentItem?.content;
        return Array.isArray(c?.secret_headers) ? c.secret_headers : [];
    }

    /** The "where do the numbers come from" controls of the Server Health settings. */
    private initTelemetrySource() {
        const root = this.shadowRoot;
        const select = root?.getElementById('telemetry-source') as AppSelect | null;
        if (!root || !select || !this.currentItem) return;

        select.options = telemetrySources(userStore.getUser(), sourceOptions(), String(select.value || 'local'));
        const onlyIts = () => applySourceVisibility(root, telemetrySource(select.value));
        select.addEventListener('change', onlyIts);
        onlyIts();
        wireSecretBoxes(root);

        const id = this.currentItem.id;
        const password = root.getElementById('tel-password');
        listWidgetSecrets(id).then(r => {
            // An answer for a form that has been drawn again, another widget's among them, is dropped.
            if (root.getElementById('tel-password') === password) showSavedSecrets(root, r.names);
        }).catch(() => { });

        root.getElementById('tel-test')?.addEventListener('click', async () => {
            const result = root.getElementById('tel-test-result');
            if (!result) return;
            result.textContent = i18n.t('general.loading');
            const typed = secretChanges(root);
            const password = typed.password?.action === 'set' ? typed.password.token
                : typed.header_value?.action === 'set' ? typed.header_value.token : '';
            const metrics = METRICS.filter(k => (root.getElementById(`metric-${k}`) as HTMLInputElement | null)?.checked);
            try {
                const reply = await testRemoteStats({ id, config: readSourceSettings(root), password });
                result.textContent = describeTest(reply, metrics);
            } catch {
                result.textContent = describeTest({ ok: false, error: 'unreachable' }, metrics);
            }
        });
    }

    private _citySearch = 0;

    /** Looks up what is written in a box and offers the cities found; picking one closes the list. */
    private async searchCity(prefix: string, onPick: (city: City, input: HTMLInputElement) => void) {
        const input = this.shadowRoot?.getElementById(`${prefix}-city`) as HTMLInputElement | null;
        const container = this.shadowRoot?.getElementById(`${prefix}-results-container`) as HTMLElement | null;
        const list = this.shadowRoot?.getElementById(`${prefix}-results`) as HTMLElement | null;
        const query = input?.value.trim();
        if (!input || !container || !list || !query) return;

        list.innerHTML = `<div class="search-loading">${i18n.t('general.loading')}</div>`;
        container.style.display = '';
        // Only the last search asked for is answered: an earlier one can arrive after it.
        const asked = ++this._citySearch;
        try {
            const cities = await searchCities(query, i18n.getLocale().code);
            if (asked !== this._citySearch) return;
            if (cities.length === 0) {
                list.innerHTML = `<div class="search-empty">${i18n.t('infra.no_match')}</div>`;
                return;
            }
            list.innerHTML = cities.map((c, i) => `
                <button type="button" class="city-result" data-index="${i}">
                    <span class="city-name">${esc(c.name)}</span>
                    <span class="city-detail">${esc(c.detail)}</span>
                </button>
            `).join('');
            list.querySelectorAll('.city-result').forEach(btn => {
                btn.addEventListener('click', () => {
                    onPick(cities[Number(btn.getAttribute('data-index'))], input);
                    container.style.display = 'none';
                });
            });
        } catch (_) {
            if (asked !== this._citySearch) return;
            list.innerHTML = `<div class="search-empty">${i18n.t('general.error')}</div>`;
        }
    }

    /** A tile is named after the city picked, unless it was given a name of its own. */
    private nameAfter(city: string, before: string) {
        const title = this.shadowRoot?.getElementById('widget-title') as HTMLInputElement | null;
        const now = title?.value.trim() ?? '';
        if (title && (now === '' || now === before.trim())) title.value = city;
        this._pickedCity = city;
    }

    private searchClockCity() {
        return this.searchCity('clock', (picked, input) => {
            this.nameAfter(picked.name, this.savedCity());
            input.value = picked.name;
            this._clockPicked = picked;
        });
    }

    private searchWeatherCity() {
        return this.searchCity('weather', (picked, input) => {
            input.value = '';
            this.takePlaceOrder();
            const before = this._weatherPlaces[0]?.city ?? '';
            this._weatherPlaces = [...this._weatherPlaces, { city: picked.name, latitude: picked.latitude, longitude: picked.longitude }].slice(0, MAX_PLACES);
            this.followFirstPlace(before);
            this.drawPlaces();
        });
    }

    /** A tile named after its first place goes on being named after it when another place takes its turn. */
    private followFirstPlace(before: string) {
        const first = this._weatherPlaces[0]?.city;
        if (first && first !== before) this.nameAfter(first, before);
    }

    private drawPlaces() {
        const list = this.shadowRoot?.getElementById('weather-places');
        if (list) {
            list.innerHTML = zoneRows(this._weatherPlaces, DRAG_HANDLE);
            bindRowReorder(list, this.shadowRoot!, { row: '.zone-row', handle: '.row-grip' });
        }
        const add = this.shadowRoot?.getElementById('weather-place-add');
        if (add) add.style.display = this._weatherPlaces.length < MAX_PLACES ? '' : 'none';
        this.redrawPreview();
    }

    /** The places in the order their rows were dragged into, each row naming the place it was drawn from. */
    private takePlaceOrder() {
        const rows = this.shadowRoot?.querySelectorAll<HTMLElement>('#weather-places .zone-row');
        if (!rows?.length) return;
        const order = [...rows].map(r => this._weatherPlaces[Number(r.dataset.zone)]).filter((p): p is WeatherPlace => !!p);
        if (order.length !== this._weatherPlaces.length) return;
        this._weatherPlaces = order;
        rows.forEach((r, i) => { r.dataset.zone = String(i); });
    }

    private searchZone() {
        return this.searchCity('clock-zone', (picked, input) => {
            input.value = '';
            if (!isSupportedTimeZone(picked.timezone)) {
                this._showSaveError(i18n.t('general.error'));
                return;
            }
            this.takeZoneOrder();
            this._clockZones = clockZones([...this._clockZones, { city: picked.name, timezone: picked.timezone, latitude: picked.latitude, longitude: picked.longitude }]);
            this.drawZones();
        });
    }

    private drawZones() {
        const list = this.shadowRoot?.getElementById('clock-zones');
        if (list) {
            list.innerHTML = zoneRows(this._clockZones, DRAG_HANDLE);
            bindRowReorder(list, this.shadowRoot!, { row: '.zone-row', handle: '.row-grip' });
        }
        const add = this.shadowRoot?.getElementById('clock-zone-add');
        if (add) add.style.display = this._clockZones.length < MAX_ZONES ? '' : 'none';
        this.redrawPreview();
    }

    /** The zones in the order their rows were dragged into, each row naming the zone it was drawn from. */
    private takeZoneOrder() {
        const rows = this.shadowRoot?.querySelectorAll<HTMLElement>('#clock-zones .zone-row');
        if (!rows?.length) return;
        const order = [...rows].map(r => this._clockZones[Number(r.dataset.zone)]).filter((z): z is ClockZone => !!z);
        if (order.length !== this._clockZones.length) return;
        this._clockZones = order;
        // Each row names its new place, so reading the form again leaves the order as it is.
        rows.forEach((r, i) => { r.dataset.zone = String(i); });
    }

    /** The city the widget was saved with, or the one picked since. */
    private savedCity(): string {
        if (this._pickedCity) return this._pickedCity;
        try {
            const c = this.currentItem?.content;
            return (typeof c === 'string' ? JSON.parse(c) : c)?.city || '';
        } catch { return ''; }
    }

    private refreshDockerContent() {
        if (!this.shadowRoot || !this.currentItem) return;
        const generalTab = this.shadowRoot.getElementById('tab-general');
        if (!generalTab) return;

        const content = typeof this.currentItem.content === 'string'
            ? JSON.parse(this.currentItem.content)
            : this.currentItem.content;

        const formData = this.renderDockerForm(content);
        // The tab is drawn again once the hosts have answered: it keeps the title field, and what was typed in it.
        const typed = (this.shadowRoot.getElementById('widget-title') as HTMLInputElement | null)?.value;
        generalTab.innerHTML = widgetTitleField(typed ?? this._titleForForm()) + formData.general;
        this.setupDockerEvents();
    }

    private setupDockerEvents() {
        if (!this.shadowRoot) return;
        const root = this.shadowRoot;

        const refreshSel = root.getElementById('docker-refresh') as AppSelect | null;
        if (refreshSel) refreshSel.options = [
            { value: '30', label: '30s' },
            { value: '60', label: '1m' },
            { value: '300', label: '5m' },
            { value: '600', label: '10m' },
        ];

        if (this.currentItem) {
            const content = typeof this.currentItem.content === 'string'
                ? JSON.parse(this.currentItem.content)
                : this.currentItem.content;

            // Always wide: a container's address is a URL with a host and a
            // port, and in the narrow dialog it was cut mid-text — measured
            // needing 72px more than the 156px it had. The two columns still
            // wait for a second host; the width does not.
            root.getElementById('modal')?.classList.add('dialog--wide');

            this.loadDockerContainers(content);
            this.loadAgentVersions();
        }

        // Picking a host on the left is what the right-hand column follows.
        root.querySelectorAll<HTMLElement>('.host-item[data-host-id]').forEach(row => {
            const select = () => {
                const id = row.dataset.hostId;
                if (!id || id === this._dockerSelectedHost) return;
                this._dockerSelectedHost = id;
                root.querySelectorAll('.host-item').forEach(x => x.classList.remove('is-selected'));
                row.classList.add('is-selected');
                // A search typed for one host shouldn't silently hide the next
                // host's containers.
                const box = root.getElementById('docker-search') as HTMLInputElement | null;
                if (box) box.value = '';
                this.applyDockerFilters();
            };
            // The tick acts on the row without selecting it.
            row.addEventListener('click', (e) => {
                if ((e.target as Element).closest('.host-pick')) return;
                select();
            });
            row.addEventListener('keydown', (e) => {
                if (isEnter(e as KeyboardEvent) || (e as KeyboardEvent).key === ' ') {
                    e.preventDefault();
                    select();
                }
            });
        });

        // Narrow the host list itself, for the installations that have enough
        // of them to make scanning slow.
        const hostSearch = root.getElementById('docker-host-search') as HTMLInputElement | null;
        hostSearch?.addEventListener('input', () => {
            const q = foldText(hostSearch.value).trim();
            root.querySelectorAll<HTMLElement>('.host-item[data-host-id]').forEach(row => {
                const name = foldText(row.querySelector('.host-name')?.textContent || '');
                row.style.display = !q || name.includes(q) ? '' : 'none';
            });
        });

        // Filter by name or image. Plain substring match on a data attribute
        // built when the row was drawn, so typing never re-queries a host.
        const search = root.getElementById('docker-search') as HTMLInputElement | null;
        search?.addEventListener('input', () => this.applyDockerFilters());


        // Which hosts this widget shows. At least one stays ticked: none would
        // be stored as "all", the opposite of what the empty list asks for.
        root.querySelectorAll<HTMLInputElement>('.docker-host-pick input').forEach(box => {
            box.addEventListener('change', () => {
                const id = box.dataset.hostId;
                if (!id) return;
                if (box.checked) this._dockerTicked.add(id);
                else if (this._dockerTicked.size > 1) this._dockerTicked.delete(id);
                else box.checked = true;
                box.closest('.host-item')?.classList.toggle('is-off', !box.checked);
            });
        });
    }

    /**
     * The monitor widget picks from services that are already being monitored,
     * so the list cannot be known until it is fetched. The form renders a
     * placeholder and setupMonitorEvents fills it in — the same shape the docker
     * form uses for its hosts.
     */
    /** The link to the page: on unless it was switched off. */
    private storeSeeAll(content: Record<string, any>): void {
        if ((this.shadowRoot?.getElementById('w-see-all') as HTMLInputElement | null)?.checked === false) content.showAll = false;
        else delete content.showAll;
    }

    /**
     * The Proxmox tile's own settings. The connection is NOT here: it is one
     * hypervisor per instance, set by an administrator in Preferences, because
     * the token must not travel to a browser. This screen only chooses what the
     * tile shows.
     */
    private renderProxmoxForm(content: any) {
        const refresh = Number(content.refreshSec) > 0 ? Number(content.refreshSec) : 30;

        // Which hypervisors there are is only known once they answer, so the list
        // of machines is a placeholder that setupProxmoxEvents fills in — the same
        // shape the Docker form uses for its hosts.
        const showNewField = `
            <div class="field-group">
                <div class="field-group check-row docker-show-new">
                    <input type="checkbox" class="tick" id="proxmox-show-new" ${content.showNew !== false ? 'checked' : ''} />
                    <label for="proxmox-show-new">${i18n.t('widget.proxmox.show_new')}</label>
                </div>
                <small>${i18n.t('widget.proxmox.show_new_desc')}</small>
            </div>`;

        const generalTab = `
            <div id="px-machines-box">
                <div class="field-group">
                    <label>${i18n.t('proxmox.machines')}</label>
                    <p class="monitor-services__state">${i18n.t('general.loading')}</p>
                </div>
            </div>
            ${showNewField}
            <div class="field-group row-aligned">
                <label>${i18n.t('widget.api.refresh_label')}</label>
                <app-select id="proxmox-refresh" value="${refresh}"></app-select>
            </div>
        `;

        return { general: generalTab, show: SHOW_FORMS.get('proxmox')!(content), customization: lookFormTemplate('proxmox') };
    }

    /** Fills the refresh choices and the list of machines. The tile only reads, so nothing here is about driving them. */
    private async setupProxmoxEvents(content: any) {
        // Wide like the Docker one: two columns when there is more than one hypervisor.
        this.shadowRoot?.getElementById('modal')?.classList.add('dialog--wide');
        const sel = this.shadowRoot?.getElementById('proxmox-refresh') as AppSelect | null;
        if (sel) sel.options = [
            { value: '15', label: '15s' },
            { value: '30', label: '30s' },
            { value: '60', label: '1m' },
            { value: '300', label: '5m' },
        ];

        const box = this.shadowRoot?.getElementById('px-machines-box');
        if (!box) return;
        try {
            this.renderProxmoxMachines(box, await loadProxmox(), content);
        } catch (err) {
            const none = (err as Error)?.message === 'proxmox.not_configured';
            box.innerHTML = `<div class="field-group"><label>${esc(i18n.t('proxmox.machines'))}</label>
                <p class="monitor-services__state">${esc(i18n.t(none ? 'proxmox.not_configured' : 'settings.proxmox_unavailable'))}</p></div>`;
        }
    }

    /**
     * Fills the list of machines: every hypervisor, one group each, the rows of
     * the Docker list — a handle to arrange by, a tick to show, a name to change.
     *
     * With a second hypervisor the same two columns Docker has for its hosts
     * appear, the left one choosing whose machines the right one lists. They are
     * all drawn at once and the choice only hides the others, so what is set on a
     * hypervisor you are not looking at is still read when saving.
     */
    private renderProxmoxMachines(box: HTMLElement, hosts: PxHost[], content: any) {
        const settings = { guestConfig: content.guestConfig, showNew: content.showNew };
        const split = hosts.length >= 2;
        if (!this._pxSelectedHost || !hosts.some(h => h.id === this._pxSelectedHost)) {
            this._pxSelectedHost = hosts[0]?.id || '';
        }

        const groups = hosts.map(h => {
            let body: string;
            if (h.error) {
                body = `<p class="docker-host-state is-error">${esc(i18n.t('proxmox.connection_error'))}</p>`;
            } else if (!h.guests?.length) {
                body = `<p class="docker-host-state">${esc(i18n.t('widget.proxmox.empty'))}</p>`;
            } else {
                body = inGuestOrder(h.guests, content.guestOrder?.[h.id]).map(g => {
                    const key = guestKey(h.id, g.vmid);
                    const entry = settings.guestConfig?.[key] ?? {};
                    const kind = g.kind === 'lxc' ? 'LXC' : 'VM';
                    return `
            <div class="docker-container-row px-machine-row" data-key="${esc(key)}" data-id="${g.vmid}" data-name="${esc(g.name)}"
                 data-search="${esc(foldText(g.name + ' ' + g.vmid + ' ' + g.node))}">
                <span class="row-grip" role="button" tabindex="0"
                      aria-label="${esc(i18n.t('widget.drag_to_arrange'))}" title="${esc(i18n.t('widget.drag_to_arrange'))}">${DRAG_HANDLE}</span>
                <input type="checkbox" class="px-machine tick"
                       ${isGuestShown(settings, h.id, g.vmid) ? 'checked' : ''}
                       title="${esc(i18n.t('docker.container_visible'))}" />
                <input type="text" class="docker-label" title="${esc(g.name)}"
                       value="${esc(entry.label || '')}" placeholder="${esc(g.name)}" />
                <span class="px-machine-meta">${kind} ${g.vmid} · ${esc(g.node)}</span>
            </div>`;
                }).join('');
            }
            // The order Proxmox lists them in, which is what "not arranged" means.
            const natural = (h.guests || []).map(g => g.vmid).join(',');
            return `<div class="docker-host-group px-host-group" data-host-id="${esc(h.id)}" data-natural="${esc(natural)}">${body}</div>`;
        }).join('');

        const search = `<input type="search" id="px-search" placeholder="${esc(i18n.t('widget.proxmox.search_machines'))}" />`;
        const list = `<div id="px-machines" class="docker-containers">${groups}</div>`;
        const hint = `<small>${i18n.t('widget.proxmox.machines_desc')}</small>`;

        const hostRow = (h: PxHost) => `
            <div class="host-item${h.id === this._pxSelectedHost ? ' is-selected' : ''}"
                 data-host-id="${esc(h.id)}" role="button" tabindex="0">
                <div class="host-info"><span class="host-name">${esc(h.name)}</span></div>
            </div>`;

        box.innerHTML = split
            ? `<div class="docker-split">
                <div class="field-group">
                    <label>${i18n.t('proxmox.hypervisors')}</label>
                    <div class="hosts-list">${hosts.map(hostRow).join('')}</div>
                </div>
                <div class="field-group">
                    <label id="px-machines-label">${i18n.t('proxmox.machines')}</label>
                    ${search}${list}${hint}
                </div>
            </div>`
            : `<div class="field-group">
                <label id="px-machines-label">${i18n.t('proxmox.machines')}</label>
                ${search}${list}${hint}
            </div>`;

        this.applyProxmoxFilters();
        bindRowReorder(box.querySelector<HTMLElement>('#px-machines')!, this.shadowRoot!, { row: '.px-machine-row', handle: '.row-grip' });

        const root = this.shadowRoot!;
        root.querySelectorAll<HTMLElement>('.host-item[data-host-id]').forEach(row => {
            const select = () => {
                const id = row.dataset.hostId;
                if (!id || id === this._pxSelectedHost) return;
                this._pxSelectedHost = id;
                root.querySelectorAll('.host-item').forEach(x => x.classList.remove('is-selected'));
                row.classList.add('is-selected');
                // A search typed for one hypervisor shouldn't hide the next one's machines.
                const q = root.getElementById('px-search') as HTMLInputElement | null;
                if (q) q.value = '';
                this.applyProxmoxFilters();
            };
            row.addEventListener('click', select);
            row.addEventListener('keydown', (e) => {
                if (isEnter(e as KeyboardEvent) || (e as KeyboardEvent).key === ' ') {
                    e.preventDefault();
                    select();
                }
            });
        });
        root.getElementById('px-search')?.addEventListener('input', () => this.applyProxmoxFilters());
    }

    /**
     * Hides what the hypervisor choice and the search box exclude. Filtering, not
     * re-fetching: the rows carry what is needed to decide, and a hidden row is
     * still read when saving.
     */
    private applyProxmoxFilters() {
        const root = this.shadowRoot;
        if (!root) return;
        const split = !!root.querySelector('.docker-split');
        const q = foldText((root.getElementById('px-search') as HTMLInputElement | null)?.value || '').trim();

        root.querySelectorAll<HTMLElement>('.px-host-group').forEach(group => {
            const thisHost = !split || group.dataset.hostId === this._pxSelectedHost;
            group.querySelectorAll<HTMLElement>('.px-machine-row').forEach(row => {
                row.style.display = thisHost && (!q || (row.dataset.search || '').includes(q)) ? '' : 'none';
            });
            group.style.display = thisHost ? '' : 'none';
        });

        const label = root.getElementById('px-machines-label');
        const name = root.querySelector('.host-item.is-selected .host-name')?.textContent?.trim();
        if (label) label.textContent = name ? `${i18n.t('proxmox.machines')} · ${name}` : i18n.t('proxmox.machines');
    }

    private renderMonitorForm(content: any) {
        const refresh = Number(content.refreshSec) > 0 ? Number(content.refreshSec) : 60;

        const generalTab = `
            <div class="field-group">
                <label>${i18n.t('monitor.select_services')}</label>
                <div id="monitor-services" class="monitor-services">
                    <p class="monitor-services__state">${i18n.t('general.loading')}</p>
                </div>
                <small>${i18n.t('monitor.select_services_desc')}</small>
            </div>
            <div class="field-group row-aligned">
                <label>${i18n.t('widget.api.refresh_label')}</label>
                <app-select id="monitor-refresh" value="${refresh}"></app-select>
            </div>
        `;

        return { general: generalTab, show: SHOW_FORMS.get('monitor')!(content), customization: lookFormTemplate('monitor') };
    }

    /**
     * Fills the service list. Everything is pre-checked when the widget has no
     * explicit selection, because that is what it renders: all of them.
     */
    private async setupMonitorEvents(content: any) {
        const refreshSel = this.shadowRoot?.getElementById('monitor-refresh') as AppSelect | null;
        if (refreshSel) refreshSel.options = [
            { value: '30', label: '30s' },
            { value: '60', label: '1m' },
            { value: '300', label: '5m' },
            { value: '600', label: '10m' },
        ];

        const box = this.shadowRoot?.getElementById('monitor-services');
        if (!box) return;

        let rows: { item_id: number; name: string; icon?: string }[] = [];
        try {
            rows = await apiService.get<{ item_id: number; name: string; icon?: string }[]>('/api/monitor/overview');
        } catch {
            box.innerHTML = `<p class="monitor-services__state">${esc(i18n.t('general.error'))}</p>`;
            return;
        }

        if (!Array.isArray(rows) || rows.length === 0) {
            box.innerHTML = `<p class="monitor-services__state">${esc(i18n.t('monitor.overview_empty'))}</p>`;
            return;
        }

        const selected: number[] = Array.isArray(content.items) ? content.items : [];
        const all = selected.length === 0;

        box.innerHTML = arrangeBy(rows, r => r.item_id, Array.isArray(content.itemOrder) ? content.itemOrder : undefined).map(r => `
            <div class="monitor-service-item" data-id="${r.item_id}">
                <span class="row-grip" role="button" tabindex="0"
                      aria-label="${esc(i18n.t('widget.drag_to_arrange'))}" title="${esc(i18n.t('widget.drag_to_arrange'))}">${DRAG_HANDLE}</span>
                <label class="monitor-service-row">
                    <input type="checkbox" class="monitor-service tick" data-id="${r.item_id}"
                           ${all || selected.includes(r.item_id) ? 'checked' : ''} />
                    <span>${esc(r.name) || '—'}</span>
                </label>
            </div>
        `).join('');
        bindRowReorder(box, this.shadowRoot!, { row: '.monitor-service-item', handle: '.row-grip' });
    }

    /** Past this many hosts, scanning the list is slower than typing a name. */
    private static readonly DOCKER_HOST_SEARCH_FROM = 6;

    /** The account's hosts a widget could show: the ones switched on that this account may use. */
    private dockerPickableHosts(): DockerHost[] {
        return this._dockerAccount
            .filter(h => h.enabled && h.usable)
            .map(h => ({ id: h.id, name: h.name, type: h.type, url: h.url }));
    }

    /**
     * The Docker form, in one of two shapes.
     *
     * With a single host there is nothing to choose between, so it stays the
     * narrow single column it has always been. From the second host on it
     * becomes master-detail: hosts on the left, the selected host's containers
     * on the right. That also removes a duplication — the hosts used to appear
     * twice, once as a list and again in a filter dropdown.
     *
     * Title, hint, refresh and save stay full width in both: they belong to the
     * widget, not to whichever host is selected.
     */
    /** What is said where the hosts go when there is none to show. */
    private noDockerHostsKey(): string {
        return this._dockerAccountFailed ? 'settings.docker_unavailable' : this._dockerAccountLoaded ? 'docker.no_hosts_configured' : 'general.loading';
    }

    private renderDockerForm(content: any) {

        const hosts = this.dockerPickableHosts();
        const refresh = Number(content.refreshSec) > 0 ? Number(content.refreshSec) : 60;
        const split = hosts.length >= 2;

        if (!this._dockerSelectedHost || !hosts.some(h => h.id === this._dockerSelectedHost)) {
            this._dockerSelectedHost = hosts[0]?.id || '';
        }

        const hostRow = (h: DockerHost) => `
            <div class="host-item${split && h.id === this._dockerSelectedHost ? ' is-selected' : ''}${this._dockerTicked.has(h.id) ? '' : ' is-off'}"
                 data-host-id="${esc(h.id)}"${split ? ' role="button" tabindex="0"' : ''}>
                <div class="host-info">
                    <span class="host-name">${esc(h.name)}</span>
                    <span class="host-meta">
                        <span class="host-tag">${h.type === 'agent' ? i18n.t('docker.host_tag_agent') : i18n.t('docker.host_type_' + h.type)}</span>
                        ${h.type === 'agent' ? `<span class="host-version" data-agent-version="${esc(h.id)}"></span>` : ''}
                    </span>
                </div>
                <label class="host-actions host-pick" title="${esc(i18n.t('docker.show_in_widget'))}">
                    <input type="checkbox" class="tick" data-host-id="${esc(h.id)}" ${this._dockerTicked.has(h.id) ? 'checked' : ''}
                           aria-label="${esc(i18n.t('docker.show_in_widget'))}" />
                    <span>${esc(i18n.t('docker.show_in_widget_short'))}</span>
                </label>
            </div>`;

        const hostsList = hosts.length > 0
            ? hosts.map(hostRow).join('')
            : `<p class="no-hosts" style="color: var(--text-dim); text-align: center; padding: 12px;">${esc(i18n.t(this.noDockerHostsKey()))}</p>`;

        // Every control below lives inside a .field-group, which is what gives
        // labels and inputs their colours, padding and focus ring. Building the
        // columns out of anything else meant restyling each property by hand,
        // and the ones that got missed rendered as bare browser defaults.
        const hostSearch = hosts.length >= WidgetConfigModal.DOCKER_HOST_SEARCH_FROM
            ? `<input type="search" id="docker-host-search"
                      placeholder="${esc(i18n.t('docker.search_hosts'))}" />`
            : '';

        // Edit mode locks the preferences drawer, so this points there rather than linking.
        const addHostBtn = `<small>${esc(i18n.t('docker.hosts_in_preferences'))}</small>`;

        const containerSearch = `<input type="search" id="docker-search"
                   placeholder="${esc(i18n.t('docker.search_containers'))}" />`;

        const containerList = `
            <div id="docker-containers" class="docker-containers">
                <p class="monitor-services__state">${i18n.t('general.loading')}</p>
            </div>`;

        const hint = `<small>${i18n.t('docker.containers_desc')}</small>`;

        // Outside the container column on purpose: it is about every host, and
        // under one host's list it read as a setting of that host.
        const showNew = content.showNew !== false;
        const showNewField = `
            <div class="field-group">
                <div class="field-group check-row docker-show-new">
                    <input type="checkbox" class="tick" id="docker-show-new" ${showNew ? 'checked' : ''} />
                    <label for="docker-show-new">${i18n.t('docker.show_new')}</label>
                </div>
                <small>${i18n.t('docker.show_new_desc')}</small>
            </div>`;

        const body = split
            ? `
            <div class="docker-split">
                <div class="field-group">
                    <label>${i18n.t('docker.hosts') || 'Docker Hosts'}</label>
                    ${hostSearch}
                    <div class="hosts-list">${hostsList}</div>
                    ${addHostBtn}
                </div>
                <div class="field-group">
                    <label id="docker-containers-label">${i18n.t('docker.containers')}</label>
                    ${containerSearch}
                    ${containerList}
                    ${hint}
                </div>
            </div>`
            : `
            <div class="field-group">
                <label>${i18n.t('docker.hosts') || 'Docker Hosts'}</label>
                <div class="hosts-list">${hostsList}</div>
                ${addHostBtn}
            </div>
            <div class="field-group">
                <label id="docker-containers-label">${i18n.t('docker.containers')}</label>
                ${containerSearch}
                ${containerList}
                ${hint}
            </div>`;

        const generalTab = `
            ${body}
            ${showNewField}
            <div class="field-group row-aligned">
                <label>${i18n.t('widget.api.refresh_label')}</label>
                <app-select id="docker-refresh" value="${refresh}"></app-select>
            </div>
        `;

        return { general: generalTab, show: SHOW_FORMS.get('docker')!(content), customization: lookFormTemplate('docker') };
    }

    /**
     * Fills the container list: every host, one section each.
     *
     * All hosts at once rather than only the active one, because the settings
     * are stored per container id regardless of which host it came from, and
     * hunting for the right host before you can tick a box is busywork. A host
     * that doesn't answer says so in its own section and leaves the rest alone.
     */
    /**
     * Fills in the version beside each agent host, once the list is drawn.
     *
     * Asked of the agent itself, so it is what is really running there, not
     * what somebody remembers installing. Each host answers on its own: one
     * that is slow or down leaves its own line blank and holds up no other.
     */
    private loadAgentVersions() {
        for (const host of this.dockerPickableHosts().filter(h => h.type === 'agent')) {
            fetchAgentVersion(host).then(version => {
                if (!version) return;
                const cell = this.shadowRoot?.querySelector<HTMLElement>(
                    `[data-agent-version="${CSS.escape(host.id)}"]`);
                if (cell) cell.textContent = version;
            });
        }
    }

    private async loadDockerContainers(content: any) {
        const box = this.shadowRoot?.getElementById('docker-containers');
        if (!box) return;

        const hosts = this.dockerPickableHosts();
        if (!hosts.length) {
            box.innerHTML = `<p class="monitor-services__state">${esc(i18n.t(this.noDockerHostsKey()))}</p>`;
            return;
        }

        const cfg: Record<string, any> = content.containerConfig || {};

        const results = await Promise.all(hosts.map(async (host) => {
            try {
                return { host, containers: await fetchContainers(host), failed: false, errorKey: '' };
            } catch (err) {
                return { host, containers: [] as DockerContainer[], failed: true, errorKey: hostErrorKey(err) };
            }
        }));

        box.innerHTML = results.map(({ host, containers, failed, errorKey }) => {
            const body = failed
                ? `<p class="docker-host-state is-error">${esc(i18n.t(errorKey))}</p>`
                : containers.length === 0
                    ? `<p class="docker-host-state">${esc(i18n.t('docker.no_containers'))}</p>`
                    : inChosenOrder(containers, content.containerOrder?.[host.id])
                        .map(c => this.dockerContainerRow(c, cfg, host, isShown({ containerConfig: cfg, showNew: content.showNew }, host.id, c)))
                        .join('');

            // No heading inside: only the selected host's group is ever shown,
            // and the label above the column already names it.
            return `<div class="docker-host-group" data-host-id="${esc(host.id)}">${body}</div>`;
        }).join('');

        this.applyDockerFilters();
        this.bindDockerReorder(box);
    }

    /** Lets the rows of a host be arranged by their handles — see bindRowReorder. */
    private bindDockerReorder(box: HTMLElement) {
        bindRowReorder(box, this.shadowRoot!, { row: '.docker-container-row', handle: '.row-grip' });
    }

    /**
     * Hides what the host selector and the search box exclude.
     *
     * Filtering rather than re-fetching: the rows already carry everything
     * needed to decide, so switching host or typing never asks a daemon again,
     * and nothing is lost — a hidden row is still read when saving, so settings
     * on a host you aren't looking at survive.
     */
    private applyDockerFilters() {
        const root = this.shadowRoot;
        if (!root) return;

        const host = this._dockerSelectedHost;
        const search = root.getElementById('docker-search') as HTMLInputElement | null;
        const q = foldText(search?.value || '').trim();

        root.querySelectorAll<HTMLElement>('.docker-host-group').forEach(group => {
            const thisHost = !host || group.dataset.hostId === host;

            group.querySelectorAll<HTMLElement>('.docker-container-row').forEach(row => {
                const matches = thisHost && (!q || (row.dataset.search || '').includes(q));
                row.style.display = matches ? '' : 'none';
            });

            group.style.display = thisHost ? '' : 'none';
        });

        // The right-hand column says whose containers these are, so the heading
        // above the host list doesn't have to be read to know.
        const label = root.getElementById('docker-containers-label');
        const name = root.querySelector('.host-item.is-selected .host-name')?.textContent?.trim();
        if (label) {
            label.textContent = name
                ? `${i18n.t('docker.containers')} · ${name}`
                : i18n.t('docker.containers');
        }
    }

    private dockerContainerRow(
        c: DockerContainer,
        cfg: Record<string, any>,
        host: DockerHost,
        showing: boolean,
    ): string {
        const sid = shortId(c.ID);
        const key = containerKey(host.id, c);
        const entry = entryOf({ containerConfig: cfg }, host.id, c);
        const name = containerName(c);

        return `
            <div class="docker-container-row" data-key="${esc(key)}" data-sid="${esc(sid)}" data-name="${esc(name)}" data-search="${esc(foldText(name + ' ' + c.Image))}">
                <span class="row-grip" role="button" tabindex="0"
                      aria-label="${esc(i18n.t('widget.drag_to_arrange'))}" title="${esc(i18n.t('widget.drag_to_arrange'))}">${DRAG_HANDLE}</span>
                <input type="checkbox" class="docker-container tick"
                       ${showing ? 'checked' : ''}
                       title="${esc(i18n.t('docker.container_visible'))}" />
                <input type="text" class="docker-label" title="${esc(name)}"
                       value="${esc(entry.label || '')}" placeholder="${esc(name)}" />
                <span class="px-machine-meta" title="${esc(c.Image)}">${esc(c.Image)}</span>
            </div>`;
    }
}

customElements.define('widget-config-modal', WidgetConfigModal);
