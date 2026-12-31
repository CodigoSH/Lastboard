import { i18n } from '../../../services/i18n';
import { copyText } from '../../../services/copyText';
import { resizeImage } from '../../../services/image';
import { adoptSharedStyles } from '../../../services/sharedStyles';
import { userStore } from '../../../store/userStore';
import { dataSections } from '../../../services/access';
import { updateStore } from '../../../store/updateStore';
import { userService } from '../../../services/userService';
import { ThemeService, asThemeChoice } from '../../../services/ThemeService';
import { apiService } from '../../../services/apiService';
import { importService } from '../../../services/importService';
import { ImportTooLargeError } from '../../../services/importPlan';
import { attentionRowHtml, beyondUpdate, heroButtonHtml, heroState, heroTextHtml, serverRowHtml, supportText, type AttentionItem, type ListState, type ServerDetails } from './aboutPanel.template';
import { aboutFmt, aboutT, accountTemplate, deviceName, hostPage, type SessionsView, type TwoFactorView, twoFactorIdle, type PasskeysView, passkeysIdle, type OidcView, oidcOff, themeTemplate, personalizationTemplate, columnsShare, MIN_COLUMNS, MAX_COLUMNS, usersTemplate, advancedTemplate, dataTemplate, monitoringTemplate, notificationsTemplate, proxmoxTemplate, dockerTemplate, aboutTemplate, ACCENTS, servicesIdle, type PxSettingsHost, type PxHostStatus, type DockerRowStatus, type ServicesView, type UserForm, type UserRow, type UsersStatus } from './SettingsContent.template';
import { providerOff, type ProviderView } from './providerPage.template';
import { fetchMonitorOverview } from '../../../services/monitorOverview';
import { askProxmox } from '../../../services/proxmoxApi';
import { sameHostUrl } from '../../../services/proxmoxMatch';
import { User, UserPreferences } from '../../../types';
import { qrMatrix, qrSvg } from '../../../services/qrCode';
import { recoveryCodesText, normalizeCode } from '../../../services/twoFactor';
import { passkeysSupported, creationOptionsFromServer, attestationToFinishBody, defaultPasskeyName } from '../../../services/passkeys';
import { setupPasswordToggles } from '../../../services/passwordToggle';
import '../Select/Select';
import '../ColorPicker/ColorPicker';
import '../IconSelectionModal/IconSelectionModal';
import { SECRET_AGAIN, secretChange } from '../../../services/secretField';
import { ALERT_TEXT_KEYS } from './alertTexts';
import { failureKey, wantsPassword } from '../../../services/failureKey';
import { forgetAccountHere } from '../../../services/accountHere';
import { loadPush, enablePush, disablePush, removePushDevice, pushIdle, type PushView } from '../../../services/pushClient';
import {
    fetchChannels, saveChannels, testChannel, addableTypes, failureText, hasPush, isChannelType, takesAddress,
    type ChannelEdit, type ChannelType, type NotifyChannel,
} from '../../../services/notifyChannels';
import { channelTitle, typeLabel } from './notifyChannels.template';
import { newProxmoxHostIds, proxmoxPayload } from './proxmoxPayload';
import {
    DEFAULT_PROFILE, PROFILES, createBody, grantsFrom, profileOf, setBool, setLevel, updateBody,
    type BoolKey, type Grants, type LevelKey, type ProfileName,
} from '../../../services/accountAccess';
import { profileNote, userPermsTemplate, userProfilesTemplate, type UserDraft } from './userPage.template';
import { parentPage } from './pagePath';
import { connectionKinds, DEFAULT_SOCKET, fetchDockerSettings, isLockedHost, saveDockerSettings, startingKind, type AccountDockerHost, type DockerEngine, type DockerHostEdit, type DockerHostType } from '../../../services/dockerHosts';
import { agentIsOld, fetchAgentVersion, fetchContainers, fetchEngine, hostErrorKey } from '../../../services/dockerShared';
import { isEnter } from '../../../services/imeKeys';
import { bindRadioKeys } from '../../../services/radioKeys';
import { BRAND_CSS } from '../brand/brandMark';
import css from './SettingsContent.css' with { type: 'text' };
import { SECTION_ICONS, type Section } from './sectionIcons';

/** The engine the host form's two-button choice is on. Anything but Podman is Docker. */
const currentEngine = (group: HTMLElement | null): DockerEngine =>
    group?.querySelector<HTMLElement>('[data-engine].active')?.dataset.engine === 'podman' ? 'podman' : 'docker';

/** What tells one control of a page from another. */
const KEPT_ON = ['action', 'change', 'to', 'step', 'theme', 'color', 'index', 'file', 'kind', 'copy', 'sessionId', 'passkeyId', 'pushId', 'perm', 'level', 'profile'];

/** How to find again, once the section is drawn anew, the control the keyboard is on. */
function selectorOf(el: HTMLElement | null | undefined): string {
    if (!el) return '';
    if (el.id) return `#${el.id}`;
    const data = Object.entries(el.dataset ?? {}).filter(([k]) => KEPT_ON.includes(k));
    return el.dataset?.action || el.dataset?.change || el.dataset?.to
        ? data.map(([k, v]) => `[data-${k.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}="${CSS.escape(v ?? '')}"]`).join('') : '';
}

class SettingsContent extends HTMLElement {
    private prefs: UserPreferences;
    private users: Array<User & UserRow> = [];
    private usersStatus: UsersStatus = 'idle';
    /** The account whose page is open ("new", its id, or none), what has been typed there and what it may do. */
    private userFormId = '';
    private userDraft: UserDraft = { username: '', password: '', label: '' };
    private userGrants: Grants = { ...PROFILES[DEFAULT_PROFILE] };
    private userProfile: ProfileName = DEFAULT_PROFILE;
    /** This account's sign-ins, for the Active sessions card. */
    private sessions: SessionsView = { status: 'idle', items: [] };
    /** This account's passkeys, for the Passkeys card. */
    private passkeys: PasskeysView = { ...passkeysIdle };
    /** This account's link to the sign-in provider, when the server has one. */
    private provider: ProviderView = { ...providerOff };
    private oidcLoaded = false;
    private oidc: OidcView = { ...oidcOff };
    /** This account's second step, for the Two-step sign-in card. */
    private twoFactor: TwoFactorView = { ...twoFactorIdle };
    /** Bookmarks of mine whose icon still comes from somewhere else. */
    private pendingIcons = 0;
    /** Bookmarks of mine already served from this instance. */
    private localIcons = 0;
    private iconsKnown = false;
    private storingIcons = false;
    private importFormat = 'auto';
    private monitoring: {
        mode: string; interval_sec: number; fail_threshold: number; cert_warn_days?: number; cert_warn_on?: boolean;
        // Read-only: alerts are on when any channel is. The channels are their own list (see `channels`).
        alerts_enabled?: boolean; notify_methods?: string[];
        // The wording this account chose for its alerts; empty is the translated default.
        text_down_title?: string; text_down_body?: string; text_up_title?: string; text_up_body?: string;
    } = { mode: 'tab', interval_sec: 300, fail_threshold: 1 };
    /** Where this account's alerts go: its list of channels, as the server holds it. */
    private channels: NotifyChannel[] = [];
    private channelsMax = 10;
    private channelsLoaded = false;
    private channelsFailed = false;
    /** The rows' switches the server has not answered yet: the screen shows them over its list. */
    private channelSwitches: Array<{ id: string; on: boolean }> = [];
    /** Each write of the channels starts once the one before it is done. */
    private channelWrites: Promise<unknown> = Promise.resolve();
    private savingChannel = false;
    /**
     * Whether the values above came from the server. The object starts as a
     * guess, and drawing switches from a guess is not a cosmetic problem: the
     * panel showed 24/7 and alerts as OFF for as long as the request took —
     * forever, if it failed — and flipping any switch then saved the guess,
     * which turned monitoring off and wiped the notification provider, URL and
     * token of anyone who touched it before the answer arrived.
     */
    private monitoringLoaded = false;
    private monitoringFailed = false;
    /** The account's push devices and whether this browser can be one. Loaded only when the alert channel is Push. */
    private push: PushView = pushIdle;
    /** How the monitored services stand, for the head of Monitoring. */
    private services: ServicesView = servicesIdle;
    /**
     * Bumped once a save is answered, so a slower GET that started earlier cannot
     * land afterwards and paint the state the user just changed. Until then, what
     * it brings is shown with that change over it.
     */
    private monitoringSeq = 0;
    /**
     * What the server holds, and the changes it has not answered yet. `monitoring` is both together, which is
     * what the screen shows; a write carries only the first and its own change.
     */
    private monitoringStored = this.monitoring;
    private monitoringPending: Array<Partial<typeof this.monitoring>> = [];
    /** Each write starts once the one before it is done: two at once can be applied in either order. */
    private monitoringWrites: Promise<unknown> = Promise.resolve();

    /**
     * The Proxmox connection. Same reason as monitoring for the `loaded` flag:
     * a form drawn from a guess can be saved back over the real thing. The
     * secret is not part of the state because the server never sends it — an
     * empty box means "keep the stored one".
     */
    private proxmox: { enabled: boolean; hosts: PxSettingsHost[] } = { enabled: false, hosts: [] };
    private proxmoxLoaded = false;
    private proxmoxFailed = false;
    /** What the last save found out, shown under the button. */
    /** What the last verification said, per host id. */
    private proxmoxStatus: Record<string, PxHostStatus> = {};
    /** Bumped on every check, so a slow answer to an older one is dropped. */
    private proxmoxCheckSeq = 0;

    /** The account's Docker hosts, with the same `loaded` flag the sections above keep. */
    private docker: { admin: boolean; hosts: AccountDockerHost[] } = { admin: false, hosts: [] };
    private dockerLoaded = false;
    private dockerFailed = false;
    private dockerStatus: Record<string, DockerRowStatus> = {};
    /** Bumped on every check, so a slow answer to an older one is dropped. */
    private dockerCheckSeq = 0;


    static get observedAttributes() {
        return ['section', 'page'];
    }

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        adoptSharedStyles(this.shadowRoot);
        bindRadioKeys(this.shadowRoot!);
        // Safe initial state while loading
        this.prefs = {
            accent_color: '#e8520e',
            language: 'en',
            widget_min_width: 140,
            beta_updates: false,
            unit_system: 'metric',
            dashboard_background: ''
        };
        // Delegated listeners attached once to the stable shadow root (they
        // survive every render() innerHTML swap). Replaces the inline on* handlers
        // that required CSP 'unsafe-inline'.
        setupPasswordToggles(this.shadowRoot!);
        this.setupDelegation();
    }

    /**
     * Single set of delegated listeners driving every control in the settings
     * panel via data-action / data-change / data-input attributes.
     */
    private setupDelegation() {
        const root = this.shadowRoot!;

        // Keyboard activation for the non-native controls (the avatar / background
        // upload tiles are focusable role="button" divs). matches() (not closest())
        // so a real <button> nested inside — e.g. remove-background — never double-fires.
        root.addEventListener('keydown', (e) => {
            const pressed = e as KeyboardEvent;
            const enter = isEnter(pressed);
            if (!enter && pressed.key !== ' ') return;
            const el = e.target as HTMLElement;
            if (el.matches?.('[role="button"]')) {
                e.preventDefault();
                el.click();
                return;
            }
            // Enter on an auto-saving text field commits it (blur fires 'change').
            if (enter && el instanceof HTMLInputElement && el.dataset.change) {
                el.blur();
                return;
            }
            // On a page that is saved by its button, Enter presses it: there is one filled button to a page.
            if (enter && el instanceof HTMLInputElement && el.closest('[data-form]')) {
                root.querySelector<HTMLElement>('app-button[variant="filled"]')?.click();
            }
        });

        root.addEventListener('click', (e) => {
            const el = (e.target as HTMLElement).closest('[data-action], [data-to]') as HTMLElement | null;
            if (!el) return;
            if (el.dataset.to !== undefined) {
                this.go(el.dataset.to);
                return;
            }
            switch (el.dataset.action) {
                case 'page-back':
                    this.goUp();
                    break;
                case 'view-status':
                    this.viewStatus();
                    break;
                case 'cert-days-up':
                case 'cert-days-down': {
                    // One day at a time, kept between 1 and 90; the box shows it at once and the save follows.
                    const now = this.monitoring.cert_warn_days || 14;
                    const next = Math.min(90, Math.max(1, now + (el.dataset.action === 'cert-days-up' ? 1 : -1)));
                    if (next !== now) this.saveMonitoring({ cert_warn_days: next });
                    break;
                }
                case 'click-file':
                    (root.getElementById(el.dataset.file!) as HTMLElement | null)?.click();
                    break;
                case 'update-username':
                    this.updateUsername((root.getElementById('username-input') as HTMLInputElement).value);
                    break;
                case 'save-panel-name':
                    this.savePanelName((root.getElementById('project-name-input') as HTMLInputElement).value);
                    break;
                case 'copy-support':
                    this.copySupport(el);
                    break;
                case 'copy-code':
                    this.copyCode(el);
                    break;
                case 'attention-open-update':
                    e.preventDefault();
                    // The update is started from the card at the top of the main page, with its own confirmation.
                    this.go('about');
                    break;
                case 'attention-open-section':
                    e.preventDefault();
                    this.go(el.dataset.section || 'notifications');
                    break;
                case 'close-session':
                    this.confirmCloseSession(Number(el.dataset.sessionId));
                    break;
                case 'close-other-sessions':
                    this.closeOtherSessions();
                    break;
                case 'oidc-connect':
                    this.connectProvider();
                    break;
                case 'oidc-disconnect':
                    this.disconnectProvider();
                    break;
                case 'oidc-retry':
                    this.fetchOidc();
                    break;
                case 'provider-save':
                    this.saveProvider();
                    break;
                case 'provider-remove':
                    this.removeProvider();
                    break;
                case 'provider-retry':
                    this.fetchProvider();
                    break;
                case 'provider-copy':
                    this.copyText(this.provider.redirectUrl, 'oidc.copied');
                    break;
                case 'passkey-add':
                    this.addPasskey();
                    break;
                case 'passkey-remove':
                    this.removePasskey(Number(el.dataset.passkeyId));
                    break;
                case 'tf-start':
                    this.startTwoFactor();
                    break;
                case 'tf-copy-key':
                    this.copyText(this.twoFactor.secret, 'two_factor.copied');
                    break;
                case 'tf-confirm':
                    this.confirmTwoFactor();
                    break;
                case 'tf-cancel':
                    this.twoFactor = { ...this.twoFactor, step: 'state', secret: '', qr: '' };
                    this.render();
                    break;
                case 'tf-new-codes':
                    this.newRecoveryCodes();
                    break;
                case 'tf-off':
                    this.turnOffTwoFactor();
                    break;
                case 'tf-copy-codes':
                    this.copyText(recoveryCodesText(this.twoFactor.codes), 'two_factor.copied');
                    break;
                case 'tf-download-codes':
                    this.downloadRecoveryCodes();
                    break;
                case 'tf-done':
                    this.twoFactor = { ...this.twoFactor, step: 'state', codes: [] };
                    this.render();
                    break;
                case 'remove-user-two-factor':
                    this.removeUserTwoFactor();
                    break;
                case 'update-password':
                    this.updatePassword();
                    break;
                case 'set-accent':
                    this.savePrefs({ accent_color: el.dataset.color! });
                    break;
                case 'step-columns':
                    this.stepColumns(Number(el.dataset.step));
                    break;
                case 'set-theme':
                    this.savePrefs({ theme: el.dataset.theme! });
                    break;
                case 'remove-background':
                    this.removeBackground();
                    break;
                case 'open-logo-picker':
                    this.openLogoPicker();
                    break;
                case 'remove-logo':
                    this.savePrefs({ project_logo: '' }, { notify: true });
                    break;
                case 'clear-monitor-data':
                    this.clearMonitorData();
                    break;
                case 'localize-icons':
                    this.localizeIcons();
                    break;
                case 'delete-channel':
                    this.deleteChannel();
                    break;
                case 'save-channel':
                    this.saveChannel();
                    break;
                case 'test-channel':
                    this.testOpenChannel();
                    break;
                case 'alert-texts-reset':
                    this.saveMonitoring({ text_down_title: '', text_down_body: '', text_up_title: '', text_up_body: '' });
                    break;
                case 'push-enable':
                    this.changePush(() => enablePush(deviceName(navigator.userAgent)));
                    break;
                case 'push-disable':
                    this.changePush(() => disablePush(this.push.thisDevice));
                    break;
                case 'push-remove':
                    this.changePush(() => removePushDevice(Number(el.dataset.pushId)));
                    break;
                case 'export-native':
                    importService.exportNative();
                    break;
                case 'user-profile':
                    this.pickUserProfile(el.dataset.profile as ProfileName);
                    break;
                case 'user-level':
                    this.userGrants = setLevel(this.userGrants, el.dataset.perm as LevelKey, Number(el.dataset.level));
                    this.userProfile = profileOf(this.userGrants);
                    this.repaintUserForm();
                    break;
                case 'save-user':
                    this.saveUser();
                    break;
                case 'save-own-label':
                    this.saveOwnLabel();
                    break;
                case 'delete-user':
                    this.deleteUser(Number(this.page));
                    break;
                case 'download-backup':
                    this.downloadBackup();
                    break;
                case 'factory-reset':
                    this.executeFactoryReset();
                    break;
                case 'perform-update':
                    this.openUpdateModal();
                    break;
                case 'check-updates':
                    this.handleManualCheckUpdates();
                    break;
                case 'delete-proxmox-host':
                    this.deleteProxmoxHost(this.openHost(this.proxmox.hosts));
                    break;
                case 'save-proxmox-host':
                    this.saveProxmoxHost();
                    break;
                case 'delete-docker-host':
                    this.deleteDockerHost(this.openHost(this.docker.hosts));
                    break;
                case 'save-docker-host':
                    this.saveDockerHost();
                    break;
            }
        });

        // Select the dots on entering the box, so the first key typed replaces
        // them and Delete empties it: there is no button for either.
        root.addEventListener('focusin', (e) => {
            const t = e.target as HTMLInputElement;
            if (t?.id === 'channel-token' || t?.id === 'proxmox-secret' || t?.id === 'docker-token') t.select();
        });

        root.addEventListener('change', (e) => {
            const el = (e.target as HTMLElement).closest('[data-change]') as HTMLElement | null;
            if (!el) return;
            switch (el.dataset.change) {
                case 'user-perm':
                    this.userGrants = setBool(this.userGrants, el.dataset.perm as BoolKey, (el as HTMLInputElement).checked);
                    this.userProfile = profileOf(this.userGrants);
                    this.repaintUserForm();
                    break;
                case 'avatar':
                    this.handleAvatarChange(e);
                    break;
                case 'background':
                    this.handleBackgroundChange(e);
                    break;
                case 'accent-picker':
                    this.savePrefs({ accent_color: (el as unknown as { value: string }).value });
                    break;
                case 'commit-columns':
                    this.commitColumns((el as HTMLInputElement).value);
                    break;
                case 'restore-backup': {
                    const file = (el as HTMLInputElement).files?.[0];
                    if (file) this.restoreBackup(file);
                    break;
                }
                case 'beta-toggle':
                    this.handleBetaToggle((el as HTMLInputElement).checked);
                    break;
                case 'import-file':
                    this.handleImport(e);
                    break;
                case 'monitoring-toggle':
                    this.saveMonitoring({ mode: (el as HTMLInputElement).checked ? 'background' : 'off' });
                    break;
                case 'channel-toggle':
                    this.toggleChannel(Number((el as HTMLElement).dataset.index ?? -1), (el as HTMLInputElement).checked);
                    break;
                case 'channel-kind':
                    this.setPushKind(el.dataset.kind === 'updates' || el.dataset.kind === 'certs' ? el.dataset.kind : 'alerts', (el as HTMLInputElement).checked);
                    break;
                case 'cert-days': {
                    // A number of days, kept within what the server accepts; an empty or wrong box puts back what was saved.
                    const box = el as HTMLInputElement;
                    const days = Math.round(Number(box.value));
                    if (!box.value.trim() || !Number.isFinite(days) || days < 1) { box.value = String((this.monitoring.cert_warn_days || 14)); break; }
                    const kept = Math.min(days, 90);
                    box.value = String(kept);
                    this.saveMonitoring({ cert_warn_days: kept }, { typed: true });
                    break;
                }
                case 'alert-text': {
                    // Only the four known fields, whatever the markup says.
                    const key = (el as HTMLElement).dataset.textKey;
                    if (key && ALERT_TEXT_KEYS.includes(key)) this.saveMonitoring({ [key]: (el as HTMLInputElement).value }, { typed: true });
                    break;
                }
            }
        });

        root.addEventListener('input', (e) => {
            // What is typed about an account is kept while its permissions, a page of their own, are being chosen.
            const box = e.target as HTMLInputElement;
            if (box.id === 'user-username') this.userDraft.username = box.value;
            if (box.id === 'user-password') this.userDraft.password = box.value;
            if (box.id === 'user-label') this.userDraft.label = box.value;
            const el = (e.target as HTMLElement).closest('[data-input]') as HTMLElement | null;
            if (el && el.dataset.input === 'update-columns') {
                this.updateColumns((el as HTMLInputElement).value);
            }
        });
    }

    private unsubscribe: (() => void) | null = null;
    private _renderPending = false;
    /** The section comes in once; what is drawn again after a save stays where it was. */
    private drawn = false;
    /** The page on screen, when it came, and the form it holds, if it is one. */
    private drawnPath = '';
    private drawnAt = 0;
    private drawnForm = '';

    /** The inner page that is open, or '' on the main page of the section. */
    private get page(): string {
        return this.getAttribute('page') ?? '';
    }

    /** Asks for a page, "users/new": whoever holds the settings moves there and keeps the browser's history. */
    private go(path: string) {
        this.dispatchEvent(new CustomEvent('settings-go', { detail: path, bubbles: true, composed: true }));
    }

    /** One level up from the page that is open. */
    private goUp() {
        const up = parentPage(this.page);
        this.go(`${this.getAttribute('section') || 'account'}${up ? `/${up}` : ''}`);
    }

    /**
     * Whether there is such a page. An address can name anything: a host that has been removed since, a page only an
     * administrator has. While what would tell is still being read, there is.
     */
    private pageExists(section: string, page: string): boolean {
        if (!page) return true;
        const user = userStore.getUser();
        switch (section) {
            case 'account': return ['user', 'pass', 'two', 'keys', 'ses'].includes(page)
                || (page === 'oidc' && (!this.oidcLoaded || this.oidc.status !== 'off')) || (page === 'label' && (!user || !!user.is_admin));
            case 'theme': return page === 'bg';
            case 'personalization': return page === 'name' || page === 'grid';
            case 'monitoring': return page === 'clear';
            case 'notifications':
                if (page === 'cert' || page === 'texts' || !this.channelsLoaded) return true;
                return page === 'new' ? addableTypes(this.channels, this.channelsMax).length > 0 : this.channels.some(c => c.id === page);
            case 'proxmox': return page === 'new' || !this.proxmoxLoaded || this.openHost(this.proxmox.hosts) >= 0;
            case 'docker': return page === 'new' || !this.dockerLoaded || this.openHost(this.docker.hosts) >= 0;
            case 'users': {
                const [id, under, ...more] = page.split('/');
                if (more.length > 0 || (under !== undefined && under !== 'perms')) return false;
                if (id === 'new' || this.usersStatus !== 'ready') return true;
                const other = this.users.find(u => String(u.id) === id);
                return !!other && (!under || !['admin', 'administrator'].includes(String(other.role).toLowerCase()));
            }
            case 'data': {
                const show = dataSections(user);
                if (page === 'reset') return show.reset;
                return ['save', 'restore'].includes(page) ? show.backup : ['export', 'import'].includes(page) && show.transfer;
            }
            case 'advanced': return page === 'provider';
            case 'about': return (page === 'needs' || page === 'server') && (!user || this.isAdministrator());
            default: return false;
        }
    }

    /** Where in its list the host whose page is open stands, or -1. */
    private openHost(hosts: Array<{ id: string }>): number {
        return hosts.findIndex((h, i) => hostPage(h, i) === this.page);
    }

    /** Reads what a section shows. */
    private load(section: string | null) {
        switch (section) {
            case 'account':
                this.fetchSessions();
                this.fetchTwoFactor();
                this.fetchPasskeys();
                this.fetchOidc();
                break;
            case 'users':
                this.fetchUsers();
                break;
            case 'advanced':
                this.fetchProvider();
                break;
            case 'monitoring':
                this.fetchMonitoring();
                this.fetchServices();
                break;
            case 'notifications':
                this.fetchMonitoring();
                this.fetchChannels();
                break;
            case 'proxmox':
                this.fetchProxmox();
                break;
            case 'docker':
                this.fetchDocker();
                break;
            case 'data':
                this.fetchPendingIcons();
                break;
            case 'about':
                this.checkForUpdates();
                this.fetchAbout();
                break;
        }
    }

    connectedCallback() {
        this.unsubscribe = userStore.subscribe(user => {
            if (user && user.preferences) {
                this.prefs = {
                    ...user.preferences,
                    project_name: user.project_name || user.preferences.project_name || 'Lastboard',
                    project_logo: user.project_logo || user.preferences.project_logo || ''
                };
                this.render();
            }
        });

        // Trigger fetch which performs the actual state sync
        this.fetchPrefs();
        this.load(this.getAttribute('section'));
        this.render();
    }

    disconnectedCallback() {
        if (this.unsubscribe) {
            this.unsubscribe();
            this.unsubscribe = null;
        }
    }

    async fetchPrefs() {
        const u = userStore.getUser();
        if (u && u.preferences) {
            this.prefs = {
                ...u.preferences,
                project_name: u.project_name || u.preferences.project_name || 'Lastboard',
                project_logo: u.project_logo || u.preferences.project_logo || ''
            };
            this.render();
        }
    }

    async fetchUsers() {
        try {
            this.users = await userService.getUsers() as Array<User & UserRow>;
            this.usersStatus = 'ready';
        } catch (e) {
            console.error("Failed to fetch users", e);
            if (this.usersStatus !== 'ready') this.usersStatus = 'error';
        }
        this.render();
    }

    /** The page with the state of every service, in place of the settings. */
    private async viewStatus() {
        const { eventBus, EVENTS } = await import('../../../services/EventBus');
        eventBus.emit(EVENTS.SHOW_MONITOR_OVERVIEW, {});
    }

    /** How the monitored services stand. A failure leaves the head without that line: the settings still work. */
    async fetchServices() {
        try {
            const rows = await fetchMonitorOverview<{ name: string; status: string }>();
            this.services = {
                status: 'ready',
                total: rows.length,
                up: rows.filter(x => x.status === 'up').length,
                down: rows.filter(x => x.status === 'down').map(x => x.name),
            };
        } catch {
            this.services = { ...servicesIdle, status: 'error' };
        }
        this.render();
    }

    async handleImport(e: Event) {
        const input = e.target as HTMLInputElement;
        const file = input.files?.[0];
        input.value = ''; // allow re-importing the same file
        if (!file) return;
        try {
            const cfg = await importService.parseFile(file, this.importFormat);
            const count = importService.countItems(cfg);
            if (!count) {
                this.tell(i18n.t('settings.import_empty'), 'error');
                return;
            }
            const { eventBus, EVENTS } = await import('../../../services/EventBus');
            // Said before anything is created: a file that listed fifty services
            // and imported forty should not leave the person counting.
            const skipped = cfg.skipped ?? 0;
            const message = i18n.t('settings.import_confirm', { count: String(count) })
                + (skipped > 0 ? ' ' + i18n.t('settings.import_skipped', { count: String(skipped) }) : '');
            eventBus.emit(EVENTS.SHOW_CONFIRMATION, {
                title: i18n.t('settings.import_dashboards'),
                message,
                onConfirm: async () => {
                    try {
                        const gridCols = userStore.getUser()?.preferences?.grid_columns || 12;
                        await importService.materialize(cfg, gridCols, i18n.t('settings.import_ungrouped'));
                        this.tell(i18n.t('settings.import_ok'));
                    } catch (err) {
                        // Say why when it is something the person can act on.
                        const why = err instanceof ImportTooLargeError ? 'settings.import_too_large'
                            : (err as Error)?.message === 'error.item_limit_reached' ? 'error.item_limit_reached'
                            : 'settings.import_fail';
                        this.tell(i18n.t(why), 'error');
                    }
                },
            });
        } catch {
            this.tell(i18n.t('settings.import_fail'), 'error');
        }
    }

    /**
     * Reads the sign-ins of this account.
     *
     * A failure leaves the card saying so and nothing else: the rest of My
     * Profile has to keep working.
     */
    async fetchSessions() {
        try {
            const items = await apiService.get<SessionsView['items']>('/api/sessions');
            this.sessions = { status: 'ready', items: Array.isArray(items) ? items : [] };
        } catch {
            this.sessions = { status: 'error', items: [] };
        }
        this.render();
    }

    /** Reads this account's passkeys; a failure leaves the card saying so and nothing else. */
    async fetchPasskeys() {
        try {
            const r = await apiService.get<{ available?: boolean; passkeys?: PasskeysView['items'] }>('/api/passkeys');
            this.passkeys = {
                status: 'ready',
                canAdd: !!r?.available && passkeysSupported(window),
                items: Array.isArray(r?.passkeys) ? r.passkeys : [],
            };
        } catch {
            this.passkeys = { status: 'error', canAdd: false, items: [] };
        }
        this.render();
    }

    /** Reads the link to the sign-in provider. A server that has none answers that there is no such thing. */
    async fetchOidc() {
        try {
            const r = await apiService.get<{ name?: string; linked?: boolean; email?: string; linked_at?: string; last_used_at?: string }>('/api/oidc');
            this.oidc = !r?.name ? { ...oidcOff } : {
                status: 'ready', name: r.name, linked: !!r.linked, email: r.email || '',
                linkedAt: r.linked_at || '', lastUsedAt: r.last_used_at || '',
            };
        } catch (e) {
            this.oidc = (e as { status?: number } | null)?.status === 404 ? { ...oidcOff } : { ...oidcOff, status: 'error' };
        }
        this.oidcLoaded = true;
        this.render();
    }

    private oidcPassword(): string {
        const input = this.shadowRoot?.querySelector<HTMLInputElement>('#oidc-password');
        if (!input?.value) input?.focus();
        return input?.value || '';
    }

    /** Joins the account to the provider: the server says where to go, and the browser goes. */
    async connectProvider() {
        const password = this.oidcPassword();
        if (!password) return;
        try {
            const r = await apiService.post<{ url?: string }>('/api/oidc/link', { current_password: password });
            if (r?.url) window.location.assign(r.url);
        } catch (e) {
            this.toastError(e);
        }
    }

    async disconnectProvider() {
        const password = this.oidcPassword();
        if (!password) return;
        const name = this.oidc.name;
        try {
            await apiService.post('/api/oidc/unlink', { current_password: password });
            this.tell(i18n.t('oidc.disconnected', { name }));
        } catch (e) {
            this.toastError(e);
        }
        this.fetchOidc();
    }

    /** Reads the sign-in provider, which only an administrator is told about. */
    async fetchProvider() {
        try {
            const r = await apiService.get<{ source?: ProviderView['source']; name?: string; issuer?: string; client_id?: string; has_secret?: boolean; redirect_url?: string }>('/api/oidc/provider');
            this.provider = !r?.source ? { ...providerOff } : {
                status: 'ready', source: r.source, name: r.name || '', issuer: r.issuer || '', clientId: r.client_id || '',
                hasSecret: !!r.has_secret, redirectUrl: r.redirect_url || '',
            };
        } catch {
            if (this.provider.status !== 'ready') this.provider = { ...providerOff, status: 'error' };
        }
        this.render();
    }

    private providerField(id: string): HTMLInputElement | null {
        return this.shadowRoot?.querySelector<HTMLInputElement>(`#provider-${id}`) ?? null;
    }

    /** The provider changed: what was typed to confirm it goes, and both views of it are read again. */
    private providerChanged(doneKey: string) {
        for (const id of ['secret', 'password']) {
            const input = this.providerField(id);
            if (input) input.value = '';
        }
        this.tell(i18n.t(doneKey));
        this.fetchProvider();
        this.fetchOidc();
    }

    async saveProvider() {
        const password = this.providerField('password');
        if (!password?.value) {
            password?.focus();
            return;
        }
        const problem = this.shadowRoot?.querySelector<HTMLElement>('#provider-problem');
        if (problem) problem.hidden = true;
        try {
            await apiService.put('/api/oidc/provider', {
                issuer: this.providerField('issuer')?.value ?? '',
                name: this.providerField('name')?.value ?? '',
                client_id: this.providerField('client')?.value ?? '',
                client_secret: this.providerField('secret')?.value ?? '',
                current_password: password.value,
            });
            this.providerChanged('oidc.saved');
        } catch (e) {
            const { message, data } = e as { message?: string; data?: { status?: number } };
            // What is wrong with the form is said beside it and stays until the next try.
            if (problem && (message === 'oidc.no_provider' || message === 'oidc.incomplete')) {
                problem.textContent = data?.status ? i18n.t('oidc.no_provider_status', { status: String(data.status) }) : i18n.t(message);
                problem.hidden = false;
                return;
            }
            this.toastError(e);
        }
    }

    async removeProvider() {
        const password = this.providerField('password');
        if (!password?.value) {
            password?.focus();
            return;
        }
        try {
            await apiService.delete('/api/oidc/provider', { current_password: password.value });
            this.providerChanged('oidc.removed');
        } catch (e) {
            this.toastError(e);
        }
    }

    /** Makes a passkey on this device: ask the server, let the browser make it, hand it back. */
    async addPasskey() {
        const password = await this.askPassword(i18n.t('passkey.add'), i18n.t('passkey.add_message'));
        if (!password) return;
        try {
            const options = creationOptionsFromServer(await apiService.post<Record<string, unknown>>('/api/passkeys/register/begin', { current_password: password }));
            let credential: PublicKeyCredential | null;
            try {
                credential = await navigator.credentials.create({ publicKey: options as unknown as PublicKeyCredentialCreationOptions }) as PublicKeyCredential | null;
            } catch (e) {
                const name = (e as { name?: string } | null)?.name;
                if (name === 'NotAllowedError' || name === 'AbortError') return;
                if (name === 'InvalidStateError') {
                    this.tell(i18n.t('passkey.device_has_one'), 'error');
                    return;
                }
                throw e;
            }
            if (!credential) return;
            const res = credential.response as AuthenticatorAttestationResponse;
            await apiService.post('/api/passkeys/register/finish', attestationToFinishBody(defaultPasskeyName(navigator.userAgent), {
                clientDataJSON: res.clientDataJSON,
                attestationObject: res.attestationObject,
            }));
            this.tell(i18n.t('passkey.created'));
        } catch (e) {
            this.toastError(e);
        }
        this.fetchPasskeys();
    }

    async removePasskey(id: number) {
        if (!id) return;
        const name = this.passkeys.items.find(p => p.id === id)?.name || '';
        // One window says what goes and asks for the password that the server wants for it.
        const password = await this.askPassword(i18n.t('action.remove'), i18n.t('passkey.remove_confirm', { name }), true);
        if (!password) return;
        try {
            await apiService.delete(`/api/passkeys/${id}`, { current_password: password });
            this.tell(i18n.t('passkey.removed'));
        } catch (e) {
            this.toastError(e);
        }
        this.fetchPasskeys();
    }

    /** Asks first: a click on the wrong line must not sign somebody out. */
    async confirmCloseSession(id: number) {
        const row = this.sessions.items.find(x => x.id === id);
        if (!row) return;
        const { eventBus, EVENTS } = await import('../../../services/EventBus');
        eventBus.emit(EVENTS.SHOW_CONFIRMATION, {
            title: i18n.t('sessions.close'),
            // The name, and the address when there is one to tell two of the same browser apart.
            message: i18n.t('sessions.close_one_confirm', { device: row.ip ? `${deviceName(row.user_agent)} (${row.ip})` : deviceName(row.user_agent) }),
            onConfirm: () => this.closeSession(id),
        });
    }

    async closeSession(id: number) {
        if (!id) return;
        try {
            await apiService.delete(`/api/sessions/${id}`);
            this.tell(i18n.t('sessions.closed'));
        } catch {
            this.tell(i18n.t('settings.save_error'), 'error');
        }
        this.fetchSessions();
    }

    /** The text of a failed request when it is a translation key, else the generic failure. */
    private failureText(e: unknown, otherwise = 'settings.save_error'): string {
        return i18n.t(failureKey(e, otherwise));
    }

    /** Says something with the drawing of the page it happened on. */
    private tell(message: string, type: 'success' | 'error' | 'warning' = 'success') {
        const section = this.getAttribute('section') as Section | null;
        window.notifier?.show({ message, type, iconHtml: section ? SECTION_ICONS[section] : undefined });
    }

    private toastError(e: unknown, otherwise?: string) {
        this.tell(this.failureText(e, otherwise), 'error');
    }

    /**
     * Makes a change, and asks for the account's password when the server answers that this one needs it.
     * Which changes do is the server's to know. False when the person closed the question.
     */
    private async withPassword(title: string, message: string, change: (password?: string) => Promise<unknown>): Promise<boolean> {
        try {
            await change();
            return true;
        } catch (e) {
            if (!wantsPassword(e)) throw e;
        }
        const password = await this.askPassword(title, message);
        if (!password) return false;
        await change(password);
        return true;
    }

    private async copyText(text: string, doneKey: string) {
        try {
            await navigator.clipboard.writeText(text);
            this.tell(i18n.t(doneKey));
        } catch {
            this.tell(i18n.t('settings.save_error'), 'error');
        }
    }

    /**
     * Reads whether this account has a second step. A failure leaves the card
     * saying so; the rest of My Profile keeps working. A setup or the recovery
     * codes on screen are not thrown away by a refresh.
     */
    async fetchTwoFactor() {
        try {
            const r = await apiService.get<{ enabled: boolean; recovery_left: number }>('/api/2fa');
            this.twoFactor = { ...this.twoFactor, status: 'ready', enabled: !!r.enabled, recoveryLeft: r.recovery_left || 0 };
        } catch {
            this.twoFactor = { ...this.twoFactor, status: 'error' };
        }
        this.render();
    }

    async startTwoFactor() {
        const password = await this.askPassword(i18n.t('two_factor.turn_on'), i18n.t('two_factor.turn_on_message'));
        if (!password) return;
        try {
            const r = await apiService.post<{ secret: string; uri: string }>('/api/2fa/setup', { current_password: password });
            this.twoFactor = {
                ...this.twoFactor, step: 'setup', secret: r.secret,
                qr: qrSvg(qrMatrix(r.uri), { size: 200 }),
            };
            this.render();
        } catch (e) {
            this.toastError(e);
        }
    }

    async confirmTwoFactor() {
        const input = this.shadowRoot!.getElementById('tf-enable-code') as HTMLInputElement | null;
        const code = normalizeCode(input?.value || '');
        if (!code) return;
        try {
            const r = await apiService.post<{ recovery_codes: string[] }>('/api/2fa/enable', { code });
            this.twoFactor = {
                ...this.twoFactor, enabled: true, recoveryLeft: r.recovery_codes.length,
                step: 'codes', codes: r.recovery_codes, secret: '', qr: '',
            };
            this.render();
        } catch (e) {
            this.toastError(e);
            // A secret that ran out cannot be confirmed any more: the card goes
            // back to Turn on, as Cancel does, instead of leaving its QR code up.
            if ((e as Error | null)?.message === 'two_factor.not_set_up') {
                this.twoFactor = { ...this.twoFactor, step: 'state', secret: '', qr: '' };
                this.render();
                return;
            }
            input?.focus();
        }
    }

    /** Asks for the account password with the same prompt the backup restore uses. */
    private async askPassword(title: string, message: string, destructive = false): Promise<string | null> {
        const modal = document.querySelector('password-confirm-modal') as any;
        if (!modal) return null;
        return (await modal.prompt(title, message, destructive)) || null;
    }

    async newRecoveryCodes() {
        const password = await this.askPassword(i18n.t('two_factor.new_codes'), i18n.t('two_factor.new_codes_message'));
        if (!password) return;
        try {
            const r = await apiService.post<{ recovery_codes: string[] }>('/api/2fa/recovery-codes', { current_password: password });
            this.twoFactor = { ...this.twoFactor, recoveryLeft: r.recovery_codes.length, step: 'codes', codes: r.recovery_codes };
            this.render();
        } catch (e) {
            this.toastError(e);
        }
    }

    async turnOffTwoFactor() {
        const password = await this.askPassword(i18n.t('two_factor.turn_off'), i18n.t('two_factor.turn_off_message'));
        if (!password) return;
        try {
            await apiService.post('/api/2fa/disable', { current_password: password });
            this.twoFactor = { ...this.twoFactor, enabled: false, recoveryLeft: 0, step: 'state', codes: [] };
            this.tell(i18n.t('two_factor.turned_off'));
            this.render();
        } catch (e) {
            this.toastError(e);
        }
    }

    private downloadRecoveryCodes() {
        const blob = new Blob([recoveryCodesText(this.twoFactor.codes)], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'lastboard-recovery-codes.txt';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    /** The administrator lifting the second step from an account whose owner is locked out. */
    async removeUserTwoFactor() {
        const id = Number(this.page);
        const user = this.users.find(u => u.id === id);
        if (!user) return;
        const password = await this.askPassword(i18n.t('two_factor.admin_remove'), i18n.t('two_factor.admin_remove_confirm', { name: user.username }), true);
        if (!password) return;
        try {
            await apiService.post('/api/users/2fa/remove', { id, admin_password: password });
            this.tell(i18n.t('two_factor.admin_removed'));
            // Drawn again without that row; what was typed is in the draft.
            this.drawnForm = '';
        } catch (e) {
            this.toastError(e);
        }
        this.fetchUsers();
    }

    async closeOtherSessions() {
        const { eventBus, EVENTS } = await import('../../../services/EventBus');
        eventBus.emit(EVENTS.SHOW_CONFIRMATION, {
            title: i18n.t('sessions.close_others'),
            message: i18n.t('sessions.close_others_confirm'),
            onConfirm: async () => {
                try {
                    await apiService.post('/api/sessions/close-others', {});
                    this.tell(i18n.t('sessions.closed'));
                } catch {
                    this.tell(i18n.t('settings.save_error'), 'error');
                }
                this.fetchSessions();
            },
        });
    }

    async clearMonitorData() {
        const { eventBus, EVENTS } = await import('../../../services/EventBus');
        eventBus.emit(EVENTS.SHOW_CONFIRMATION, {
            title: i18n.t('monitor.clear_all'),
            message: i18n.t('monitor.clear_all_confirm'),
            confirmLabel: i18n.t('monitor.clear_all'),
            destructive: true,
            onConfirm: async () => {
                try {
                    await apiService.delete('/api/monitor/history');
                    this.tell(i18n.t('monitor.data_cleared'));
                } catch {
                    this.tell(i18n.t('settings.save_error'), 'error');
                }
            },
        });
    }

    /**
     * What needs the administrator, and the server's details, for their rows in About and the page behind
     * each. Asked only for the administrator, who is the one shown them, and silent on failure like the
     * other optional cards: About still shows the product and its update.
     */
    private attention: AttentionItem[] = [];
    private attentionState: ListState = 'loading';
    private details: ServerDetails | null = null;
    private detailsFailed = false;

    async fetchAbout() {
        if (!this.isAdministrator()) return;
        const [attention, details] = await Promise.all([
            apiService.get<{ items: AttentionItem[] }>('/api/system/attention').then(r => r?.items ?? []).catch(() => null),
            apiService.get<ServerDetails>('/api/system/details').catch(() => null),
        ]);
        // What was read before stays when this time it could not be.
        if (attention) this.attention = attention;
        this.attentionState = attention ? 'read' : 'failed';
        if (details) this.details = details;
        this.detailsFailed = !details;
        if (this.getAttribute('section') === 'about') this.paintAbout();
    }

    /**
     * Puts what was just read into About in place: the two rows that follow it. Not a whole render, which would
     * take the keyboard off a button being pressed. Its inner pages show nothing else, so they are drawn again.
     * Before the section exists there is nothing to paint, and the render that draws it reads the same fields.
     */
    private paintAbout() {
        const root = this.shadowRoot;
        if (!root || this.getAttribute('section') !== 'about') return;
        if (this.page) {
            this.render();
            return;
        }
        const needs = root.getElementById('attention-host');
        const server = root.getElementById('server-host');
        if (!needs || !server) return;
        const items = beyondUpdate(this.attentionNow(), this.updateInfo);
        const held = selectorOf(root.activeElement as HTMLElement | null);
        needs.innerHTML = attentionRowHtml(items, aboutT, aboutFmt, this.attentionState);
        server.innerHTML = serverRowHtml(this.details, aboutT, aboutFmt, this.detailsFailed);
        if (held && !root.activeElement) root.querySelector<HTMLElement>(held)?.focus({ preventScroll: true });
    }

    /** The server's list, and a newer version when the update check has found one. */
    private attentionNow(): AttentionItem[] {
        const info = this.updateInfo;
        return info?.available && info.latest_version
            ? [...this.attention, { key: 'update', tone: 'info', params: { version: String(info.latest_version) } }]
            : this.attention;
    }

    /**
     * Copies the command or setting beside a button, and says so on the button itself, which is where the
     * person is looking. Where the clipboard cannot be written the text is selected instead, ready for Ctrl+C.
     */
    private async copyCode(button: HTMLElement) {
        if (!(await copyText(button.dataset.copy ?? ''))) {
            const code = button.parentElement?.querySelector('code');
            const selection = window.getSelection();
            if (code && selection) {
                const range = document.createRange();
                range.selectNodeContents(code);
                selection.removeAllRanges();
                selection.addRange(range);
            }
            return;
        }
        const was = button.getAttribute('aria-label') ?? '';
        const done = button.dataset.done ?? was;
        button.classList.add('about-code__copy--done');
        button.setAttribute('aria-label', done);
        button.title = done;
        window.setTimeout(() => {
            button.classList.remove('about-code__copy--done');
            button.setAttribute('aria-label', was);
            button.title = was;
        }, 1600);
    }

    /** Copies what a support request needs; where the clipboard is not allowed (plain HTTP), shows it selected. */
    private async copySupport(button: HTMLElement) {
        if (!this.details) return;
        try {
            await navigator.clipboard.writeText(supportText(this.details));
            const label = button.querySelector('span');
            if (label) label.textContent = i18n.t('server_info.copied');
        } catch {
            const area = this.shadowRoot?.getElementById('support-text') as HTMLTextAreaElement | null;
            if (!area) return;
            area.hidden = false;
            area.focus();
            area.select();
        }
    }

    /**
     * Reads how many of my bookmarks still fetch their icon from elsewhere.
     *
     * A failure here is silent on purpose: this only decides whether an
     * optional card is drawn, and an error toast about it would be noise on a
     * settings screen the user opened to do something else.
     */
    async fetchPendingIcons() {
        try {
            const r = await apiService.get<{ pending: number; local: number }>('/api/icons/pending');
            const before = this.iconsKnown ? `${this.pendingIcons}/${this.localIcons}` : '';
            this.iconsKnown = true;
            this.pendingIcons = r?.pending ?? 0;
            this.localIcons = r?.local ?? 0;
            if (before !== `${this.pendingIcons}/${this.localIcons}`) this.render();
        } catch {
            this.pendingIcons = 0;
        }
    }

    /**
     * Brings the remaining icons in, on demand.
     *
     * The server does this by itself when it starts, so pressing this means
     * that pass could not finish — no connection at the time, or a provider
     * that was down. It calls the same routine, and reports what is left
     * rather than claiming success it can't verify.
     */
    async localizeIcons() {
        if (this.storingIcons) return;
        this.storingIcons = true;
        this.render();

        try {
            const r = await apiService.post<{ stored: number; failed: number; pending: number; local: number }>(
                '/api/icons/localize', {},
            );
            this.pendingIcons = r?.pending ?? 0;
            this.localIcons = r?.local ?? this.localIcons;

            if (r?.failed) {
                this.tell(i18n.t('settings.icons_stored_partial', { stored: String(r.stored), failed: String(r.failed) }), 'error');
            } else {
                this.tell(i18n.t('settings.icons_stored', { count: String(r?.stored ?? 0) }));
            }
        } catch {
            this.tell(i18n.t('settings.save_error'), 'error');
        } finally {
            this.storingIcons = false;
            this.render();
        }
    }

    async fetchMonitoring() {
        const seq = this.monitoringSeq;
        this.monitoringFailed = false;
        try {
            const loaded = await apiService.get<typeof this.monitoring>('/api/monitor/settings');
            // A save happened while this was in flight: its response is newer
            // than ours, so drop what we fetched instead of undoing it.
            if (seq !== this.monitoringSeq) return;
            this.monitoringStored = loaded;
            this.monitoring = this.monitoringWithPending();
            this.monitoringLoaded = true;
            this.render();
        } catch (e) {
            console.error("Failed to fetch monitoring settings", e);
            if (seq !== this.monitoringSeq) return;
            this.monitoringFailed = true;
            this.render();
        }
    }

    async fetchPush() {
        try {
            this.push = await loadPush();
        } catch (e) {
            console.error('Failed to load push devices', e);
        }
        this.render();
    }

    /**
     * Runs one change to this account's push devices and redraws. The browser's own refusal (the person
     * said no to the permission prompt) and a server's are told apart, because only the first is
     * something the person can fix, and only in the browser.
     */
    async changePush(change: () => Promise<void>) {
        if (this.push.busy) return;
        this.push = { ...this.push, busy: true };
        this.render();
        try {
            await change();
        } catch (e) {
            const denied = e instanceof Error && e.message === 'push.permission_denied';
            this.tell(i18n.t(denied ? 'push.permission_denied' : 'push.failed'), 'error');
        }
        await this.fetchPush();
        this.push = { ...this.push, busy: false };
        this.render();
    }

    // Global (system-wide) setting, so it goes through the monitor endpoint
    // rather than savePrefs. The change is on screen at once. `typed` is for a
    // text box, which already shows it: drawing then would take away whatever
    // is being typed in the next one.
    saveMonitoring(patch: Partial<typeof this.monitoring>, opts: { typed?: boolean } = {}): Promise<void> {
        // Never build a save on top of the placeholder: without the server's
        // values every field we did not touch would be sent as its default.
        if (!this.monitoringLoaded) return Promise.resolve();
        this.monitoringPending.push(patch);
        if (opts.typed) this.monitoring = this.monitoringWithPending();
        else this.showMonitoring();
        const done = this.monitoringWrites.then(() => this.sendMonitoring(patch));
        this.monitoringWrites = done.catch(() => {});
        return done;
    }

    private async sendMonitoring(patch: Partial<typeof this.monitoring>) {
        let saved: typeof this.monitoring | null = null;
        try {
            saved = await apiService.post<typeof this.monitoring>('/api/monitor/settings', { ...this.monitoringStored, ...patch });
            this.monitoringStored = saved;
        } catch {
            // Said below, once what was refused is off the screen.
        }
        this.monitoringPending.shift();
        this.monitoringSeq++;
        this.showMonitoring();
        if (!saved) {
            this.tell(i18n.t('settings.save_error'), 'error');
            return;
        }
        const { eventBus, EVENTS } = await import('../../../services/EventBus');
        eventBus.emit(EVENTS.MONITORING_CHANGED, { mode: saved.mode });
        this.tell(i18n.t('settings.saved'));
    }

    private monitoringWithPending(): typeof this.monitoring {
        return Object.assign({}, this.monitoringStored, ...this.monitoringPending);
    }

    /** Draws only if something these sections show is not what is on screen. */
    private showMonitoring() {
        const shown = (m: typeof this.monitoring) => JSON.stringify([
            m.mode, m.interval_sec, m.fail_threshold, m.cert_warn_days, m.cert_warn_on,
            ...ALERT_TEXT_KEYS.map(k => (m as Record<string, unknown>)[k] ?? ''),
        ]);
        const next = this.monitoringWithPending();
        const changed = shown(next) !== shown(this.monitoring);
        this.monitoring = next;
        if (changed) this.render();
    }

    async fetchProxmox() {
        this.proxmoxFailed = false;
        try {
            this.proxmox = await apiService.get<typeof this.proxmox>('/api/proxmox/settings');
            this.proxmoxLoaded = true;
        } catch {
            this.proxmoxFailed = true;
        }
        this.render();
        // And then ask the hypervisors themselves. Opening the section used to
        // show every host grey with its address underneath, as though nothing
        // had ever connected, and only editing one turned it green — so the
        // list said least about the state of a connection precisely when
        // somebody had come to look at it.
        if (this.proxmoxLoaded && !this.proxmoxFailed) this.verifyProxmox();
    }

    /** What its page was opened for: one hypervisor, added or edited. */
    async saveProxmoxHost() {
        if (!this.proxmoxLoaded) return;
        const root = this.shadowRoot!;
        const val = (id: string) => (root.getElementById(id) as HTMLInputElement | null)?.value.trim() ?? '';
        const on = (id: string) => !!(root.getElementById(id) as HTMLInputElement | null)?.checked;

        const index = this.openHost(this.proxmox.hosts);
        const existing = index >= 0 ? this.proxmox.hosts[index] : undefined;
        const url = val('proxmox-url');
        const tokenId = val('proxmox-token-id');
        const change = secretChange((root.getElementById('proxmox-secret') as HTMLInputElement | null)?.value ?? '', !!existing?.has_secret);
        const hasSecret = change.action === 'set' || (change.action === 'keep' && !!existing?.has_secret);
        const enabled = on('proxmox-enabled');

        // Enabled with nothing behind it would put a page in the top bar with
        // nothing to draw. Left off, an incomplete one is just a draft.
        if (enabled && (!url || !tokenId || !hasSecret)) {
            this.tell(i18n.t('settings.proxmox_needs_connection'), 'error');
            return;
        }

        const edited: PxSettingsHost & { secret?: string; clear_secret?: boolean } = {
            id: existing?.id || '',
            name: val('proxmox-name'),
            url, token_id: tokenId,
            insecure: on('proxmox-insecure'),
            enabled,
            has_secret: hasSecret,
            // Only what was typed over the dots travels, and removal has its own mark.
            secret: change.action === 'set' ? change.token : '',
            clear_secret: change.action === 'clear',
        };
        // Two connections to the same address are allowed — a second token with
        // narrower permissions is a real thing to want — but they are almost
        // always a mistake, and the summary adds every hypervisor up, so the
        // same server lands in every total twice. Said once, and it saves.
        if (this.proxmox.hosts.some((h, i) => i !== index && sameHostUrl(h.url || '', url))) {
            this.tell(i18n.t('proxmox.duplicate_host'), 'warning');
        }

        const hosts = [...this.proxmox.hosts] as (PxSettingsHost & { secret?: string; clear_secret?: boolean })[];
        if (existing) hosts[index] = edited; else hosts.push(edited);

        if (await this.putProxmoxHosts(hosts)) {
            this.go('proxmox');
            this.verifyProxmox();
        }
    }

    /** Removing one asks first: it takes its machines' icons out of reach. */
    deleteProxmoxHost(index: number) {
        const h = this.proxmox.hosts[index];
        if (!h) return;
        import('../../../services/EventBus').then(({ eventBus, EVENTS }) => {
            eventBus.emit(EVENTS.SHOW_CONFIRMATION, {
                title: i18n.t('action.remove'),
                message: h.name || i18n.t('widget.proxmox.name'),
                confirmLabel: i18n.t('action.remove'),
                destructive: true,
                onConfirm: async () => {
                    const hosts = this.proxmox.hosts.filter((_, i) => i !== index);
                    if (await this.putProxmoxHosts(hosts)) this.verifyProxmox();
                },
            });
        });
    }

    /**
     * Writes the whole list, because that is what the server takes as the
     * truth: a host missing from it is one that was removed.
     *
     * Every host that is not the one being edited is sent back exactly as it
     * came, with no secret — which the server reads as "keep the one you have".
     */
    private async putProxmoxHosts(hosts: (PxSettingsHost & { secret?: string; clear_secret?: boolean })[]): Promise<boolean> {
        try {
            const before = this.proxmox.hosts;
            await apiService.post('/api/proxmox/settings', proxmoxPayload(hosts));
            // Re-read: the server prefixes a bare address with https://, mints
            // the ids, and is the only one that knows a secret is now stored.
            this.proxmox = await apiService.get<typeof this.proxmox>('/api/proxmox/settings');
            // A hypervisor that has just been added is the moment somebody wants its machines on the board:
            // the window opens by itself, and only if there turns out to be something to offer.
            const added = newProxmoxHostIds(before, this.proxmox.hosts);
            if (added.length) document.dispatchEvent(new CustomEvent('detect-services', { detail: { source: 'proxmox', hostId: added[0], hostIds: added, quiet: true } }));
            this.render();
            const { eventBus: bus, EVENTS: E } = await import('../../../services/EventBus');
            bus.emit(E.PROXMOX_CHANGED, { enabled: this.proxmox.enabled });
            this.tell(i18n.t('settings.saved'));
            return true;
        } catch (e) {
            // The refusals the person can put right, said as what they are.
            const key = String((e as Error)?.message || '').trim();
            this.tell(i18n.t(key === 'proxmox.invalid_url' || key === SECRET_AGAIN ? key : 'settings.save_error'), 'error');
            return false;
        }
    }

    /**
     * Asks every hypervisor, with what was just saved, and says what came back.
     *
     * "Saved" is not the answer anyone wants here — a typo in a token saves
     * perfectly. This reads the overview, which is the same call the page
     * makes, so a green line means that host will work and the permissions it
     * names are the token's real ones, straight from /access/permissions.
     */
    async verifyProxmox() {
        const seq = ++this.proxmoxCheckSeq;
        const enabled = this.proxmox.hosts.filter(h => h.enabled && h.id);
        if (!enabled.length) { this.proxmoxStatus = {}; this.render(); return; }
        this.proxmoxStatus = Object.fromEntries(enabled.map(h => [h.id, { state: 'testing' } as PxHostStatus]));
        this.render();
        let status: Record<string, PxHostStatus>;
        try {
            const hosts = await askProxmox();
            const byId = new Map(hosts.map(h => [h.id, h]));
            const next: Record<string, PxHostStatus> = {};
            for (const h of enabled) {
                const got = byId.get(h.id);
                // One host failing says nothing about the others, so each row
                // answers for itself.
                next[h.id] = !got || got.error
                    ? { state: 'error', key: got?.error || 'proxmox.connection_error' }
                    : { state: 'ok', nodes: got.nodes?.length ?? 0, guests: got.guests?.length ?? 0, power: !!got.caps?.power };
            }
            status = next;
        } catch (e) {
            const key = String((e as Error)?.message || '').trim();
            const failure: PxHostStatus = { state: 'error', key: key.startsWith('proxmox.') ? key : 'proxmox.connection_error' };
            status = Object.fromEntries(enabled.map(h => [h.id, failure]));
        }
        if (seq !== this.proxmoxCheckSeq) return;
        this.proxmoxStatus = status;
        this.render();
    }

    async fetchDocker() {
        this.dockerFailed = false;
        try {
            const s = await fetchDockerSettings(true);
            this.docker = { admin: s.admin, hosts: s.hosts };
            this.dockerLoaded = true;
        } catch {
            this.dockerFailed = true;
        }
        this.render();
        // Ask the hosts themselves, as the hypervisors are asked: a host that
        // saved fine can still be one nothing answers at.
        if (this.dockerLoaded && !this.dockerFailed) this.verifyDocker();
    }

    /**
     * What the page of a Docker host needs once drawn: which boxes show follows the engine and the kind.
     *
     * A member is offered the agent only. A host it cannot use has no connection on its page, and nothing here.
     */
    private bindDockerForm() {
        const root = this.shadowRoot!;
        const typeSel = root.getElementById('docker-type') as any;
        const engineSel = root.getElementById('docker-engine') as HTMLElement | null;
        if (!typeSel || !engineSel) return;
        const h = this.docker.hosts[this.openHost(this.docker.hosts)] ?? null;
        const engine = () => currentEngine(engineSel);
        const fillKinds = (wanted?: string) => {
            typeSel.options = connectionKinds(engine(), this.docker.admin).map(k => ({
                value: k,
                label: i18n.t(k === 'agent' ? 'docker.host_type_agent' : `docker.host_type_${k}`),
            }));
            typeSel.value = startingKind(engine(), this.docker.admin, wanted as DockerHostType | undefined);
        };
        const show = (id: string, on: boolean) => {
            const el = root.getElementById(id);
            if (el) el.hidden = !on;
        };
        const sync = () => {
            const kind = typeSel.value || 'agent';
            show('docker-url-row', kind !== 'local');
            show('docker-socket-row', kind === 'local');
            show('docker-token-row', kind === 'agent');
            const socket = root.getElementById('docker-socket') as HTMLInputElement | null;
            if (socket) socket.placeholder = DEFAULT_SOCKET[engine()];
            const hint = root.getElementById('docker-hint');
            if (hint) hint.textContent = i18n.t(`docker.hint_${kind === 'local' ? 'local' : 'agent'}_${engine()}`);
            show('docker-hint', kind !== 'tcp' && kind !== 'tls');
        };
        engineSel.addEventListener('click', (e) => {
            const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-engine]');
            if (!btn || btn.dataset.engine === engine()) return;
            engineSel.querySelectorAll<HTMLElement>('[data-engine]').forEach(b => {
                b.classList.toggle('active', b === btn);
                b.setAttribute('aria-pressed', String(b === btn));
            });
            fillKinds(typeSel.value);
            sync();
        });
        typeSel.addEventListener('change', sync);
        // A new host starts on the agent; one that exists, on the kind it has.
        fillKinds(h?.type);
        sync();
        void this.showAgentVersion(h);
    }

    /** The release a saved agent runs, under its address; nothing for a host that is not saved or not an agent. */
    private async showAgentVersion(h: { id: string; name: string; type: string; url: string } | null) {
        const note = this.shadowRoot?.getElementById('docker-agent-note') as HTMLElement | null;
        if (!note) return;
        if (!h || h.type !== 'agent') return;
        const known = this.dockerStatus[h.id]?.version;
        const version = known ?? await fetchAgentVersion({ id: h.id, name: h.name, type: 'agent', url: h.url });
        // The page may have been left meanwhile, and its line with it.
        if (!version || !note.isConnected) return;
        const old = agentIsOld(version);
        note.textContent = i18n.t('settings.docker_agent_version', { version }) + (old ? ` — ${i18n.t('settings.docker_agent_old')}` : '');
        note.classList.toggle('is-warn', old);
        note.hidden = false;
    }

    /** What its page was opened for: one host, added or edited. */
    async saveDockerHost() {
        if (!this.dockerLoaded) return;
        const root = this.shadowRoot!;
        const val = (id: string) => (root.getElementById(id) as HTMLInputElement | null)?.value.trim() ?? '';

        const index = this.openHost(this.docker.hosts);
        const existing = index >= 0 ? this.docker.hosts[index] : undefined;
        const locked = !!existing && isLockedHost(existing);
        const type = locked ? existing!.type : ((root.getElementById('docker-type') as any)?.value || 'agent');
        const engine: DockerEngine = locked ? (existing!.engine ?? 'docker') : currentEngine(root.getElementById('docker-engine'));
        // A local host's address is the socket it reads; empty is the engine's usual one.
        const url = locked ? existing!.url : (type === 'local' ? val('docker-socket') : val('docker-url'));

        if (type !== 'local' && !url) {
            this.tell(i18n.t('docker.missing_url'), 'error');
            return;
        }

        const edited: DockerHostEdit = {
            id: existing?.id || '',
            name: val('docker-name'),
            type, url, engine,
            enabled: !!(root.getElementById('docker-enabled') as HTMLInputElement | null)?.checked,
            has_token: !!existing?.has_token && type === 'agent',
            usable: true,
            // Only an agent has a token; the box says what became of it.
            tokenBox: type === 'agent' && !locked ? (root.getElementById('docker-token') as HTMLInputElement | null)?.value ?? '' : undefined,
        };

        const hosts: DockerHostEdit[] = this.docker.hosts.map(h => ({ ...h }));
        if (existing) hosts[index] = edited; else hosts.push(edited);

        if (await this.putDockerHosts(hosts)) {
            this.go('docker');
            this.verifyDocker();
        }
    }

    /** Removing one asks first: widgets that showed it lose it, and its token goes with it. */
    deleteDockerHost(index: number) {
        const h = this.docker.hosts[index];
        if (!h) return;
        import('../../../services/EventBus').then(({ eventBus, EVENTS }) => {
            eventBus.emit(EVENTS.SHOW_CONFIRMATION, {
                title: i18n.t('action.remove'),
                message: h.name || i18n.t('widget.docker.name'),
                confirmLabel: i18n.t('action.remove'),
                destructive: true,
                onConfirm: async () => {
                    const hosts = this.docker.hosts.filter((_, i) => i !== index);
                    if (await this.putDockerHosts(hosts)) this.verifyDocker();
                },
            });
        });
    }

    /**
     * Writes the whole list, as the server takes it for the truth. Every host
     * not being edited goes back as it came, with no token: "keep yours".
     */
    private async putDockerHosts(hosts: DockerHostEdit[]): Promise<boolean> {
        try {
            const next = await saveDockerSettings(hosts);
            this.docker = { admin: next.admin, hosts: next.hosts };
            this.render();
            this.tell(i18n.t('settings.saved'));
            return true;
        } catch (e) {
            const key = String((e as Error)?.message || '').trim();
            this.tell(i18n.t(key.startsWith('docker.') || key === SECRET_AGAIN ? key : 'settings.save_error'), 'error');
            return false;
        }
    }

    /** Lists what each host holds, so a green line means a widget will draw it. */
    async verifyDocker() {
        const seq = ++this.dockerCheckSeq;
        const hosts = this.docker.hosts.filter(h => h.enabled && h.usable);
        if (!hosts.length) { this.dockerStatus = {}; this.render(); return; }
        this.dockerStatus = Object.fromEntries(hosts.map(h => [h.id, { state: 'testing' } as DockerRowStatus]));
        this.render();
        await Promise.all(hosts.map(async h => {
            const host = { id: h.id, name: h.name, type: h.type, url: h.url };
            let status: DockerRowStatus;
            try {
                const [containers, version, engine] = await Promise.all([
                    fetchContainers(host),
                    h.type === 'agent' ? fetchAgentVersion(host) : Promise.resolve(null),
                    fetchEngine(host),
                ]);
                status = { state: 'ok', containers: containers.length, version };
                // The host's own word on its engine wins; the server has already saved it.
                if (engine && engine !== (h.engine ?? 'docker')) {
                    this.docker = { ...this.docker, hosts: this.docker.hosts.map(x => x.id === h.id ? { ...x, engine } : x) };
                }
            } catch (err) {
                status = { state: 'error', key: hostErrorKey(err) };
            }
            if (seq !== this.dockerCheckSeq) return;
            this.dockerStatus = { ...this.dockerStatus, [h.id]: status };
            this.render();
        }));
    }

    // ── Channels: where alerts go ───────────────────────────────────────────────

    async fetchChannels() {
        this.channelsFailed = false;
        try {
            const got = await fetchChannels();
            this.channels = got.channels;
            this.channelsMax = got.max;
            this.channelsLoaded = true;
        } catch (e) {
            console.error('Failed to fetch the alert channels', e);
            this.channelsFailed = true;
        }
        this.render();
        // The browsers push reaches are only asked for when push is in the list.
        if (this.channelsLoaded && hasPush(this.channels)) this.fetchPush();
    }

    /** What the page of a channel needs once drawn: which boxes show follows its kind. */
    private bindChannelForm() {
        const root = this.shadowRoot!;
        const typeSel = root.getElementById('channel-type') as any;
        if (!typeSel) return;
        const c = this.channels.find(x => x.id === this.page) ?? null;
        const kinds = c ? [c.type] : addableTypes(this.channels, this.channelsMax);
        if (kinds.length === 0) return;
        typeSel.options = kinds.map(k => ({ value: k, label: typeLabel(k, (key, p) => i18n.t(key, p)) }));
        typeSel.value = c ? c.type : kinds[0];
        const show = (id: string, on: boolean) => {
            const el = root.getElementById(id);
            if (el) el.hidden = !on;
        };
        const sync = () => {
            const kind = (typeSel.value || kinds[0]) as ChannelType;
            const address = takesAddress(kind);
            show('channel-url-row', address);
            show('channel-token-row', address);
            show('channel-push-note', !address);
            const url = root.getElementById('channel-url') as HTMLInputElement | null;
            if (url) url.placeholder = kind === 'ntfy' ? 'https://ntfy.sh/my-topic' : kind === 'gotify' ? 'https://gotify.example.com' : 'https://…';
        };
        typeSel.addEventListener('change', sync);
        sync();
    }

    /** What the page holds, as a channel: the form over what the server listed. */
    private openChannel(): ChannelEdit | null {
        const root = this.shadowRoot!;
        const val = (id: string) => (root.getElementById(id) as HTMLInputElement | null)?.value ?? '';
        const existing = this.channels.find(c => c.id === this.page);
        // The page of push has no form: what it shows is what is stored.
        if (existing?.type === 'push') return { ...existing };
        const type = (existing?.type ?? ((root.getElementById('channel-type') as any)?.value || 'ntfy')) as ChannelType;
        if (!isChannelType(type)) return null;
        return {
            id: existing?.id || '',
            name: val('channel-name').trim(),
            type,
            url: takesAddress(type) ? val('channel-url').trim() : '',
            // Its switch is on its row, in the list.
            enabled: existing?.enabled ?? true,
            alerts: !!(root.getElementById('channel-alerts') as HTMLInputElement | null)?.checked,
            updates: this.isAdministrator() && !!(root.getElementById('channel-updates') as HTMLInputElement | null)?.checked,
            certs: !!(root.getElementById('channel-certs') as HTMLInputElement | null)?.checked,
            has_token: !!existing?.has_token && takesAddress(type),
            last: existing?.last ?? null,
            last_test: existing?.last_test ?? null,
            tokenBox: takesAddress(type) ? val('channel-token') : undefined,
        };
    }

    /** What its page was opened for: one channel, added or edited. */
    async saveChannel() {
        // A second press while the first is on its way would add a new channel twice.
        if (!this.channelsLoaded || this.savingChannel) return;
        const edited = this.openChannel();
        if (!edited) return;
        if (takesAddress(edited.type) && !edited.url) {
            this.tell(i18n.t('error.invalid_url'), 'error');
            return;
        }
        this.savingChannel = true;
        try {
            const before = new Set(this.channels.map(c => c.id));
            // Its switch is not on this page: one that was moved in the list and is on its way stays as it was moved.
            if (await this.putChannels(stored => edited.id ? stored.map(c => c.id === edited.id ? { ...edited, enabled: c.enabled } : c) : [...stored, edited])) {
                // Push is of no use until a browser is turned on, which is on its page.
                const push = edited.id ? undefined : this.channels.find(c => c.type === 'push' && !before.has(c.id));
                this.go(push ? `notifications/${push.id}` : 'notifications');
            }
        } finally {
            this.savingChannel = false;
        }
    }

    /** A switch on a row: that channel on or off, and nothing else about it. */
    private async toggleChannel(index: number, on: boolean) {
        const c = this.channels[index];
        if (!c || !this.channelsLoaded) return;
        const change = { id: c.id, on };
        this.channelSwitches.push(change);
        const ok = await this.putChannels(stored => stored.map(x => x.id === change.id ? { ...x, enabled: on } : x));
        this.channelSwitches.splice(this.channelSwitches.indexOf(change), 1);
        if (!ok) this.render(); // the switch goes back to what the server holds
    }

    /** What push carries saves as it is touched: its page has nothing else to save. On the others it goes with the form. */
    private async setPushKind(kind: 'alerts' | 'certs' | 'updates', on: boolean) {
        const c = this.channels.find(x => x.id === this.page);
        if (c?.type !== 'push') return;
        if (!(await this.putChannels(stored => stored.map(x => x.id === c.id ? { ...x, [kind]: on } : x)))) this.render();
    }

    /** The server's list, with the switches on their way as they were set. */
    private shownChannels(): NotifyChannel[] {
        return this.channelSwitches.reduce(
            (list, change) => list.map(c => c.id === change.id ? { ...c, enabled: change.on } : c),
            this.channels,
        );
    }

    /** Removing one asks first: its token goes with it. */
    private deleteChannel() {
        const c = this.channels.find(x => x.id === this.page);
        if (!c) return;
        const name = channelTitle(c, (key, p) => i18n.t(key, p));
        import('../../../services/EventBus').then(({ eventBus, EVENTS }) => {
            eventBus.emit(EVENTS.SHOW_CONFIRMATION, {
                title: i18n.t('action.remove'),
                message: name,
                confirmLabel: i18n.t('action.remove'),
                destructive: true,
                onConfirm: async () => {
                    await this.putChannels(stored => stored.filter(x => x.id !== c.id));
                },
            });
        });
    }

    /**
     * Writes the whole list, as the server takes it for the truth. The list is made when its turn comes, from
     * what the server then holds, so that it carries every write before it and nothing that was refused.
     */
    private putChannels(change: (stored: ChannelEdit[]) => ChannelEdit[]): Promise<boolean> {
        const done = this.channelWrites.then(() => this.sendChannels(change(this.channels.map(c => ({ ...c })))));
        this.channelWrites = done.catch(() => {});
        return done;
    }

    private async sendChannels(list: ChannelEdit[]): Promise<boolean> {
        try {
            const next = await saveChannels(list);
            this.channels = next.channels;
            this.channelsMax = next.max;
            this.monitoringSeq++;
            this.render();
            if (hasPush(this.channels)) this.fetchPush();
            const { eventBus, EVENTS } = await import('../../../services/EventBus');
            eventBus.emit(EVENTS.MONITORING_CHANGED, { mode: this.monitoringStored.mode });
            this.tell(i18n.t('settings.saved'));
            return true;
        } catch (e) {
            const key = String((e as Error)?.message || '').trim();
            this.tell(i18n.t(key === 'error.invalid_url' || key === SECRET_AGAIN ? key : 'settings.save_error'), 'error');
            return false;
        }
    }

    /** Sends a test alert to the channel as its page holds it, and says there what came of it. */
    async testOpenChannel() {
        const c = this.openChannel();
        const result = this.shadowRoot?.getElementById('channel-test-result') as HTMLElement | null;
        if (!c || !result) return;
        const say = (text: string, bad: boolean) => { result.textContent = text; result.style.color = bad ? 'var(--danger-color)' : 'var(--success-color)'; };
        say('…', false);
        try {
            await testChannel(c);
            say(i18n.t('settings.notify_test_ok'), false);
        } catch (e) {
            const word = String((e as Error)?.message || '').trim();
            if (word === 'error.invalid_url' || word === SECRET_AGAIN) { say(i18n.t(word), true); return; }
            const why = failureText(word);
            say(i18n.t('notify.test_failed', { reason: i18n.t(why.key, why.params) }), true);
        }
        // What the test came to is on the channel now: the head says it, over the form as it is.
        if (c.id) { void fetchChannels().then(got => { this.channels = got.channels; this.refreshHead(); }).catch(() => { /* the page already said it */ }); }
    }

    attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null) {
        // Before it is on the page, connectedCallback is still to come and reads everything.
        if (oldValue === newValue || !this.isConnected) return;
        if (name === 'section') this.load(newValue);
        if (name === 'page') {
            const section = this.getAttribute('section');
            if (section === 'account' && newValue === 'ses') this.fetchSessions();
            if (section === 'about' && newValue === 'server') this.fetchAbout();
        }
        // A secret waiting to be confirmed and what was typed about an account do not outlive their page.
        if (this.twoFactor.step === 'setup') this.twoFactor = { ...this.twoFactor, step: 'state', secret: '', qr: '' };
        if (this.getAttribute('section') !== 'users' || this.page.split('/')[0] !== this.userFormId) this.leaveUserForm();
        this.render();
    }

    // --- Logic Layer Delegates ---

    // notify: show a "Saved"/error toast. Used for auto-saved text fields (e.g.
    // the project name) where the change isn't otherwise visually obvious; the
    // aesthetic prefs (theme/accent/language) stay silent since the UI reacts.
    async savePrefs(newPrefs: Partial<UserPreferences>, opts: { notify?: boolean } = {}): Promise<boolean> {
        // Optimistic UI state update
        this.prefs = { ...this.prefs, ...newPrefs };

        if (newPrefs.accent_color) {
            this.applyAccent(newPrefs.accent_color);
        }
        if (newPrefs.language) {
            i18n.setLanguage(newPrefs.language);
        }
        if (newPrefs.theme) {
            ThemeService.apply(asThemeChoice(newPrefs.theme));
        }

        let ok = true;
        try {
            await userStore.updatePreferences(newPrefs);
        } catch {
            // userStore took back what was refused, told the user, and the
            // subscription brought it here. The language and the theme put
            // on the page above are left to take off. A copy of this.prefs
            // from before would also undo what was changed since.
            ok = false;
            const kept = userStore.getUser()?.preferences;
            if (newPrefs.language && kept?.language) {
                i18n.setLanguage(kept.language);
            }
            if (newPrefs.theme) {
                ThemeService.apply(asThemeChoice(kept?.theme));
            }
        }
        this.render();
        if (ok && opts.notify) this.tell(i18n.t('settings.saved'));
        return ok;
    }

    private async savePanelName(name: string) {
        if (await this.savePrefs({ project_name: name.trim() || 'Lastboard' }, { notify: true })) this.go('personalization');
    }

    applyAccent(color: string) {
        let hex = color;

        if (!color.startsWith('#')) {
            hex = ACCENTS[color] || '#e8520e';
        }

        document.documentElement.style.setProperty('--accent', hex);

        // Update RGB variable for transparency effects
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        if (!isNaN(r) && !isNaN(g) && !isNaN(b)) {
            document.documentElement.style.setProperty('--accent-rgb', `${r}, ${g}, ${b}`);
        }
    }

    async handleBetaToggle(checked: boolean) {
        // savePrefs re-renders, which repaints the badge.
        this.savePrefs({ beta_updates: checked }, { notify: true });
    }

    updateColumns(value: string) {
        const valSpan = this.shadowRoot!.getElementById('val-grid_columns');
        if (valSpan) valSpan.textContent = value;
        const control = this.shadowRoot!.getElementById('grid-ctl');
        control?.style.setProperty('--cols', value);
        control?.style.setProperty('--fill', columnsShare(Number(value)));
        control?.querySelectorAll('.grid-ctl__ticks span').forEach(tick => tick.classList.toggle('on', tick.textContent === value));
        const held = this.shadowRoot!.activeElement;
        control?.querySelectorAll<HTMLButtonElement>('.grid-ctl__step').forEach(button => {
            button.disabled = Number(value) === (button.dataset.step === '-1' ? MIN_COLUMNS : MAX_COLUMNS);
            // A button turned off drops the keyboard: the slider it moves takes it.
            if (button.disabled && button === held) this.shadowRoot!.getElementById('grid-columns-input')?.focus();
        });
        const said = this.shadowRoot!.getElementById('set-head-note');
        if (said) said.textContent = `${i18n.t('settings.grid_columns')}: ${value}`;
        document.documentElement.style.setProperty('--user-preferred-columns', value);
    }

    /** One column fewer or more, from the buttons beside the slider. */
    stepColumns(step: number) {
        const input = this.shadowRoot!.getElementById('grid-columns-input') as HTMLInputElement | null;
        if (!input) return;
        const value = String(Math.min(MAX_COLUMNS, Math.max(MIN_COLUMNS, Number(input.value) + step)));
        if (value === input.value) return;
        input.value = value;
        this.updateColumns(value);
        void this.commitColumns(value);
    }

    // Saved without going through savePrefs on purpose: that re-renders the
    // panel, and rebuilding the slider mid-drag (or between arrow keys) would
    // steal the focus the user is still holding.
    async commitColumns(value: string) {
        const val = parseInt(value);
        this.prefs = { ...this.prefs, grid_columns: val };
        try {
            await userStore.updatePreferences({ grid_columns: val });
            this.tell(i18n.t('settings.saved'));
        } catch {
            // userStore rolled back and already told the user.
        }
    }

    async updateUsername(newUsername: string) {
        const u = userStore.getUser();
        if (!u) return;
        if (!newUsername.trim()) {
            this.tell(i18n.t('notifier.username_required'), 'error');
            return;
        }
        let saved = false;
        const asked = await this.withPassword(i18n.t('general.save'), i18n.t('users.admin_password_message'), async password => {
            saved = await userStore.updateProfile({
                username: newUsername,
                avatar_url: this.prefs.avatar_url || u.avatar_url
            }, password);
        });
        if (!asked) return;
        // Said only when the server took it; otherwise the page stays, with what was typed, to try again.
        if (!saved) return;
        this.go('account');
        this.tell(i18n.t('notifier.username_updated'));
    }

    async updatePassword() {
        const currentPw = (this.shadowRoot!.getElementById('current-password') as HTMLInputElement)?.value;
        const newPw = (this.shadowRoot!.getElementById('new-password') as HTMLInputElement)?.value;
        const confirmPw = (this.shadowRoot!.getElementById('confirm-password') as HTMLInputElement)?.value;

        if (!currentPw) {
            this.tell(i18n.t('notifier.password_required'), 'error');
            return;
        }

        if (newPw !== confirmPw) {
            this.tell(i18n.t('notifier.password_mismatch'), 'error');
            return;
        }

        if (!newPw) {
            this.tell(i18n.t('notifier.password_empty'), 'error');
            return;
        }

        try {
            await userStore.changePassword({
                current_password: currentPw,
                new_password: newPw
            });

            // Clear inputs
            (this.shadowRoot!.getElementById('current-password') as HTMLInputElement).value = '';
            (this.shadowRoot!.getElementById('new-password') as HTMLInputElement).value = '';
            (this.shadowRoot!.getElementById('confirm-password') as HTMLInputElement).value = '';

            // Show success message
            this.tell(i18n.t('notifier.password_changed_relogin'));

            // Session was invalidated by backend, redirect to login
            setTimeout(() => {
                // Clear local storage
                forgetAccountHere();
                document.body.style.opacity = '0';
                window.location.href = '/login';
            }, 2000);
        } catch (e) {
            this.toastError(e);
        }
    }

    async handleAvatarChange(e: Event) {
        const file = (e.target as HTMLInputElement).files?.[0];
        if (!file) return;

        // Validation: Must be image
        if (!file.type.startsWith('image/')) {
            this.tell(i18n.t('notifier.invalid_image_type'), 'error');
            return;
        }

        try {
            const resizedDataUrl = await resizeImage(file, 256, 256);
            const u = userStore.getUser();
            if (!u) return;

            // Optimistic localized update
            this.prefs.avatar_url = resizedDataUrl;

            const saved = await userStore.updateProfile({
                username: u.username,
                avatar_url: resizedDataUrl
            });

            // A refused picture is not kept: the next save of the name would send it again.
            if (!saved) this.prefs.avatar_url = u.avatar_url;
            this.render();
            if (saved) this.tell(i18n.t('notifier.avatar_updated'));
        } catch (error) {
            console.error('Resize failed', error);
            this.tell(i18n.t('notifier.avatar_error'), 'error');
        }
    }

    async handleBackgroundChange(e: Event) {
        const file = (e.target as HTMLInputElement).files?.[0];
        if (!file) return;

        // Validation: Must be image
        if (!file.type.startsWith('image/')) {
            this.tell(i18n.t('notifier.invalid_image_type'), 'error');
            return;
        }

        try {
            // Backgrounds can be larger than avatars. 1920x1080 is a good balance.
            const resizedDataUrl = await resizeImage(file, 1920, 1080);
            
            // Optimistic localized update
            this.prefs.dashboard_background = resizedDataUrl;

            await this.savePrefs({
                dashboard_background: resizedDataUrl
            }, { notify: true });

            this.render();
        } catch (error) {
            console.error('Background resize failed', error);
            this.tell(i18n.t('notifier.save_error'), 'error');
        }
    }

    async removeBackground() {
        try {
            this.prefs.dashboard_background = '';
            await this.savePrefs({
                dashboard_background: ''
            }, { notify: true });
            this.render();
        } catch (error) {
            this.tell(i18n.t('notifier.save_error'), 'error');
        }
    }

    async openLogoPicker() {
        let modal = document.body.querySelector('icon-selection-modal') as any;
        if (!modal) {
            modal = document.createElement('icon-selection-modal');
            document.body.appendChild(modal);
        }
        const result: string | null = await modal.open();
        if (result) {
            this.prefs.project_logo = result;
            await this.savePrefs({ project_logo: result }, { notify: true });
        }
    }

    // --- User Management Logic ---

    private leaveUserForm() {
        this.userFormId = '';
        this.userDraft = { username: '', password: '', label: '' };
    }

    /** The account whose page is open, once the list is here; its form starts from what the account has. */
    private userForm(): UserForm | null {
        if (!this.page || this.usersStatus !== 'ready') return null;
        const [id = '', under] = this.page.split('/');
        const user = id === 'new' ? null : this.users.find(u => String(u.id) === id);
        if (user === undefined) return null;
        if (this.userFormId !== id) {
            this.userFormId = id;
            this.userDraft = { username: user?.username ?? '', password: '', label: user?.label ?? '' };
            this.userGrants = user ? grantsFrom(user.grants as Partial<Grants>) : { ...PROFILES[DEFAULT_PROFILE] };
            this.userProfile = user ? profileOf(this.userGrants) : DEFAULT_PROFILE;
        }
        return { user, draft: this.userDraft, profile: this.userProfile, grants: this.userGrants, perms: under === 'perms' };
    }

    /** Profiles and permissions follow the choice; the fields above are never redrawn. */
    private repaintUserForm() {
        const root = this.shadowRoot!;
        const t = (k: string) => i18n.t(k);
        const held = selectorOf(root.activeElement as HTMLElement | null);
        const profiles = root.getElementById('user-profiles');
        if (profiles) profiles.innerHTML = userProfilesTemplate(t, this.userProfile);
        const perms = root.getElementById('user-perms');
        if (perms) perms.innerHTML = userPermsTemplate(t, this.userGrants);
        // The row that leads to the permissions says the profile, and so does the head of their page.
        const said = perms ? root.getElementById('set-head-note') : root.querySelector('#user-perms-row .set-row__text > span');
        if (said) said.textContent = profileNote(t, this.userProfile);
        if (held) root.querySelector<HTMLElement>(held)?.focus({ preventScroll: true });
    }

    private pickUserProfile(profile: ProfileName) {
        if (profile === 'custom') return;
        this.userGrants = { ...PROFILES[profile] };
        this.userProfile = profile;
        this.repaintUserForm();
    }

    async saveUser() {
        const id = this.userFormId === 'new' ? null : Number(this.userFormId);
        const form = {
            username: this.userDraft.username.trim(),
            password: this.userDraft.password,
            label: this.userDraft.label,
            profile: this.userProfile,
            grants: this.userGrants,
        };

        if (!form.username || (id === null && !form.password)) {
            this.tell(i18n.t(id === null ? 'notifier.fields_required' : 'notifier.username_required'), 'error');
            return;
        }

        try {
            const saved = await this.withPassword(i18n.t(id === null ? 'action.add_user' : 'general.save'), i18n.t('users.admin_password_message'),
                password => id === null
                    ? userService.createUser(createBody(form, password ?? ''))
                    : userService.adminUpdateUser(updateBody(id, form, password)));
            if (!saved) return;
            this.tell(i18n.t(id === null ? 'notifier.user_created' : 'notifier.user_updated'));
            this.go('users');
            this.fetchUsers();
        } catch (e) {
            // The form stays open, with what was typed, to try again.
            this.toastError(e, id === null ? 'notifier.user_create_error' : 'notifier.user_update_error');
        }
    }

    /** The administrator naming its own account from Profile. */
    async saveOwnLabel() {
        const input = this.shadowRoot!.getElementById('own-label-input') as HTMLInputElement;
        try {
            await userService.setOwnLabel(input.value);
            await userStore.fetchUser();
            this.go('account');
            this.tell(i18n.t('users.label_saved'));
        } catch (e) {
            this.tell(i18n.t('settings.save_error'), 'error');
        }
    }

    async deleteUser(id: number) {
        const confirmationModal = document.querySelector('confirmation-modal') as any;
        if (confirmationModal) {
            const confirmed = await confirmationModal.confirm(
                i18n.t('general.delete'),
                i18n.t('notifier.user_delete_confirm'),
                '',
                true,
            );
            if (!confirmed) return;
        }

        const passwordModal = document.querySelector('password-confirm-modal') as any;
        if (passwordModal) {
            const password = await passwordModal.prompt(
                i18n.t('general.delete'),
                i18n.t('notifier.user_delete_confirm'),
                true,
            );
            if (!password) return;

            try {
                // Optimistic UI Update
                this.users = this.users.filter(u => u.id !== id);
                this.render();

                await userService.deleteUser(id, password);
                this.tell(i18n.t('notifier.user_deleted'));
                this.fetchUsers();
            } catch (e: any) {
                this.fetchUsers();
                if (e.message === 'error.cannot_delete_superadmin') this.tell(i18n.t('notifier.user_delete_superadmin'), 'error');
                else this.toastError(e, 'notifier.user_delete_error');
            }
        }
    }

    // --- Rendering ---

    getContent(section: string, page = this.page) {
        const user = userStore.getUser() || {
            username: 'Guest',
            role: i18n.t('role.view_only'),
            avatar_url: '',
            accent_color: '#e8520e',
            language: 'en',
            preferences: {}
        } as User;

        switch (section) {
            case 'account':
                return accountTemplate(user, this.sessions, this.twoFactor, this.passkeys, page, this.oidc);

            case 'theme':
                return themeTemplate(this.prefs, page);

            case 'personalization': {
                return personalizationTemplate(this.prefs, page);
            }

            case 'advanced':
                return advancedTemplate(this.provider, page);

            case 'data':
                return dataTemplate({ known: this.iconsKnown, pending: this.pendingIcons, local: this.localIcons, storing: this.storingIcons }, dataSections(userStore.getUser()), page);

            case 'monitoring':
                return monitoringTemplate(this.monitoring, this.monitoringLoaded, this.monitoringFailed, this.services, page);

            case 'notifications':
                return notificationsTemplate({
                    loaded: this.monitoringLoaded && this.channelsLoaded,
                    failed: this.monitoringFailed || this.channelsFailed,
                    channels: this.shownChannels(),
                    max: this.channelsMax,
                    monitoringOn: this.monitoring.mode === 'background',
                    failThreshold: this.monitoring.fail_threshold,
                    certWarnDays: (this.monitoring.cert_warn_days || 14),
                    push: this.push,
                    texts: this.monitoring as Record<string, unknown>,
                    admin: this.isAdministrator(),
                }, page);

            case 'docker':
                return dockerTemplate(this.docker, this.dockerLoaded, this.dockerFailed, this.dockerStatus, page);

            case 'proxmox':
                return proxmoxTemplate(this.proxmox, this.proxmoxLoaded, this.proxmoxFailed, this.proxmoxStatus, page);

            case 'users':
                return usersTemplate(this.users, user, this.usersStatus, this.userForm());

            case 'about':
                return aboutTemplate(this.version, this.updateInfo, this.isAdministrator(), user.preferences?.beta_updates || false, this.isCheckingUpdates, this.attentionNow(), this.details, page, this.attentionState, this.detailsFailed);

            default:
                return `<div class="bento-card"><h3>${section}</h3><p class="settings-content__text-dim">${i18n.t('settings.default_module_desc')}</p></div>`;
        }
    }

    // --- Update System Logic ---
    private version = 'v2.0.0-Beta.14'; // Populated by checkForUpdates() from backend
    private updateInfo: any = null;
    private checkUpdatesPromise: Promise<void> | null = null;
    private isCheckingUpdates = false;

    async handleManualCheckUpdates() {
        if (this.isCheckingUpdates) return;
        const button = () => this.shadowRoot?.querySelector<HTMLElement>('#about-hero-act app-button')?.shadowRoot?.querySelector('button');
        // The button is drawn again when the answer comes: whoever pressed it from the keyboard is left on it.
        const wasHere = !!button()?.matches(':focus');
        this.isCheckingUpdates = true;
        this.updateUpdateUI();

        try {
            await this.checkForUpdates(true);
            // One that could not be made says so on the card, and never that all is up to date.
            if (this.updateInfo && !this.updateInfo.available && !this.updateInfo.check_error) {
                this.tell(i18n.t('settings.up_to_date'));
            }
        } finally {
            this.isCheckingUpdates = false;
            this.updateUpdateUI();
            if (wasHere) button()?.focus();
        }
    }

    /**
     * `fresh` is the button: the server looks again instead of repeating its last
     * answer. If a check is already running it is waited for first — it may have
     * been started before the release existed — and then asked again.
     */
    async checkForUpdates(fresh = false) {
        if (this.checkUpdatesPromise) {
            if (!fresh) return this.checkUpdatesPromise;
            await this.checkUpdatesPromise;
        }

        this.checkUpdatesPromise = (async () => {
            try {
                const { updateService } = await import('../../../services/UpdateService');
                const isBeta = this.prefs.beta_updates || false;

                this.updateInfo = await updateService.check(isBeta, fresh);
                if (this.updateInfo) {
                    this.version = this.updateInfo.current_version;
                    // Keep the store current so the modal always opens on the
                    // latest result — including a check that ran while it was
                    // already open.
                    updateStore.setInfo(this.updateInfo);
                    this.updateUpdateUI();
                }
            } catch (e) {
                console.error("Check update failed", e);
            } finally {
                this.checkUpdatesPromise = null;
            }
        })();

        return this.checkUpdatesPromise;
    }



    /**
     * Hands the update over to the modal.
     *
     * This panel used to run the whole thing inline, which meant the progress
     * lived in markup that any re-render of this section wiped, and it vanished
     * altogether if the drawer was closed. Here it only opens the modal; the
     * process itself belongs to updateStore.
     */
    private openUpdateModal() {
        const modal = document.querySelector('update-modal') as any;
        if (!modal) return;
        updateStore.setInfo(this.updateInfo);
        modal.open();
    }

    // --- System Logic ---

    async downloadBackup() {
        const modal = document.querySelector('backup-modal') as any;
        if (!modal) return;

        // null is a cancelled dialog; an empty string is the plain file.
        const password: string | null = await modal.prompt();
        if (password === null) return;

        // A backup holds every account's password hash and every service's key,
        // so the server wants the administrator's own password for one.
        const account = await this.askPassword(i18n.t('action.download_backup'), i18n.t('backup.download_account_message'));
        if (!account) return;

        try {
            const { blob, filename } = await apiService.postForFile('/api/system/backup', { password, current_password: account });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10_000);
        } catch (e) {
            console.error('Backup error', e);
            const reason = (e as Error | null)?.message || '';
            const named = ['error.current_password_incorrect', 'auth.too_many_attempts', 'error.password_min_length',
                'backup.too_large'].includes(reason);
            this.tell(i18n.t(named ? reason : 'general.error'), 'error');
        }
    }

    /** A protected backup says so at the top of the file; no need to open it whole. */
    private async isProtectedBackup(file: File): Promise<boolean> {
        const head = await file.slice(0, 512).text();
        return /"encrypted"\s*:\s*true/.test(head);
    }

    async restoreBackup(file: File) {
        if (!file) return;

        const confirmationModal = document.querySelector('confirmation-modal') as any;
        if (confirmationModal) {
            const confirmed = await confirmationModal.confirm(
                i18n.t('general.restore'),
                i18n.t('notifier.restore_confirm')
            );
            if (!confirmed) return;
        }

        const protectedFile = await this.isProtectedBackup(file);
        const passwordModal = document.querySelector('password-confirm-modal') as any;

        // The server wants the administrator's own password for a restore: it
        // puts back every account and every way of signing in.
        const account = await this.askPassword(i18n.t('general.restore'), i18n.t('backup.restore_account_message'));
        if (!account) return;

        // A wrong password asks again rather than throwing the choice away.
        for (;;) {
            const formData = new FormData();
            formData.append('current_password', account);
            formData.append('backup_file', file);

            if (protectedFile) {
                if (!passwordModal) return;
                const password = await passwordModal.prompt(
                    i18n.t('general.restore'),
                    i18n.t('backup.password_required')
                );
                if (!password) return;
                formData.append('password', password);
            }

            try {
                await apiService.postForm('/api/system/restore', formData);
                this.tell(i18n.t('notifier.restore_success'));
                // Clear all localStorage so stale cached items/dashboard IDs don't
                // survive into the fresh session. The server also sends Clear-Site-Data
                // to wipe browser cache and cookies, but localStorage is cleared here
                // as a fallback for browsers that don't support that header.
                setTimeout(() => {
                    localStorage.clear();
                    window.location.href = '/';
                }, 2000);
                return;
            } catch (e) {
                console.error('Restore error', e);
                if (protectedFile && (e as Error).message === 'backup.wrong_password') {
                    this.tell(i18n.t('backup.wrong_password'), 'error');
                    continue;
                }
                // A file the server refused for a reason it named says that
                // reason; anything else is the general failure.
                const reason = (e as Error).message;
                const named = ['error.invalid_backup_format', 'backup.newer_version', 'backup.too_large',
                    'error.current_password_incorrect', 'auth.too_many_attempts'].includes(reason);
                this.tell(i18n.t(named ? reason : 'notifier.restore_failed'), 'error');
                return;
            }
        }
    }



    async executeFactoryReset() {

        const passwordModal = document.querySelector('password-confirm-modal') as any;
        if (!passwordModal) return;

        const password = await passwordModal.prompt(
            i18n.t('settings.factory_reset'),
            i18n.t('settings.confirm_reset_msg'),
            true,
        );

        if (!password) return;

        const btn = this.shadowRoot!.getElementById('btn-reset-confirm') as HTMLButtonElement;

        try {
            if (btn) {
                btn.disabled = true;
                btn.textContent = i18n.t('settings.restoring') || "Restoring...";
            }

            await apiService.post('/api/system/reset', { password });

            // Show Overlay
            const overlay = document.createElement('div');
            Object.assign(overlay.style, {
                position: 'fixed', top: '0', left: '0', width: '100%', height: '100%',
                backgroundColor: 'rgba(0,0,0,0.9)', zIndex: '9999',
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                color: 'white', fontFamily: 'var(--font-main, sans-serif)'
            });

            overlay.innerHTML = `
                <div style="border: 4px solid #333; border-top: 4px solid var(--accent, #0078d4); border-radius: 50%; width: 50px; height: 50px; animation: spin 1s linear infinite; margin-bottom: 24px;"></div>
                <h2 style="margin: 0; font-weight: 500;">${i18n.t('notifier.system_restarting')}</h2>
                <p style="opacity: 0.7; margin-top: 8px;">${i18n.t('notifier.please_wait')}</p>
                <style>@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }</style>
            `;
            document.body.appendChild(overlay);

            // Poll for recovery
            let attempts = 0;
            const poll = async () => {
                attempts++;
                try {
                    const check = await fetch('/', { method: 'HEAD', cache: 'no-store' });
                    if (check.ok) {
                        window.location.href = '/setup';
                        return;
                    }
                } catch (e) {
                    // Still down
                }
                if (attempts < 60) setTimeout(poll, 1000);
                else window.location.href = '/setup'; // Fallback after 60s
            };

            // Wait 2s for shutdown, then start polling
            setTimeout(poll, 2000);

        } catch (e) {
            console.error('Reset error', e);
            // A password the server refused says so; only the rest is "your connection".
            const reason = (e as Error).message;
            const named = reason === 'error.current_password_incorrect' || reason === 'auth.too_many_attempts';
            this.tell(i18n.t(named ? reason : 'notifier.reset_error'), 'error');
        }
    }

    render() {
        if (this._renderPending) return;
        this._renderPending = true;
        requestAnimationFrame(() => {
            this._renderPending = false;
            this._doRender();
        });
    }

    private _doRender() {
        const root = this.shadowRoot!;
        const section = this.getAttribute('section') || 'account';
        const page = this.page;
        if (!this.pageExists(section, page)) {
            // Never an empty form in its place: saving that would add what somebody meant to change.
            this.go(section);
            return;
        }
        const content = this.getContent(section, page);
        const path = page ? `${section}/${page}` : section;
        const form = /data-form="([^"]*)"/.exec(content)?.[1] ?? '';
        // An answer arriving does not take away what is being typed: the form stays and only its head follows.
        if (form && form === this.drawnForm && path === this.drawnPath) {
            this.refreshHead(content);
            return;
        }
        const active = root.activeElement as HTMLElement | null;
        const held = selectorOf(active);
        const from = this.drawnPath;
        if (path !== from) this.drawnAt = performance.now();
        this.drawnPath = path;
        this.drawnForm = form;
        // How long the page has been here: drawn again, the way back goes on with its first blinks and does not start over.
        root.innerHTML = `
            <style>${BRAND_CSS}${css}</style>
            <div${this.drawn ? '' : ' class="fade-in"'} style="--here-for: ${Math.round(this.drawnAt - performance.now())}ms">
                ${content}
            </div>
        `;

        const first = !this.drawn;
        this.drawn = true;

        this.initSelects();
        this.bindDockerForm();
        this.bindChannelForm();

        if (path === from) {
            if (held) {
                const again = root.querySelector<HTMLElement>(held);
                (again?.shadowRoot?.querySelector<HTMLElement>('button, [tabindex]') ?? again)?.focus({ preventScroll: true });
            }
        } else if (!first) {
            this.placeFocus(section, page, from, !!active);
        }

        if (section === 'about') {
            this.updateBetaBadgeVisuals();
        }
    }

    /**
     * The keyboard follows the pages: going in it lands on the way back, coming out on the row that was taken. A
     * change of section made from the menu leaves it in the menu.
     */
    private placeFocus(section: string, page: string, from: string, wasInside: boolean) {
        const root = this.shadowRoot!;
        const sameSection = from.split('/')[0] === section;
        if (!sameSection && !wasInside) return;
        const path = page ? `${section}/${page}` : section;
        const row = from.startsWith(`${path}/`) ? root.querySelector<HTMLElement>(`button[data-to="${CSS.escape(from)}"]`) : null;
        const back = root.querySelector<HTMLElement>('.set-back');
        const target = row ?? (page && back && back.offsetParent !== null ? back : root.querySelector<HTMLElement>('.set-head h2, .about-hero h2'));
        target?.focus({ preventScroll: !row });
        if (row) row.scrollIntoView({ block: 'nearest' });
    }

    /** Writes what the head says now, and nothing else of the page. */
    private refreshHead(content = this.getContent(this.getAttribute('section') || 'account')) {
        const root = this.shadowRoot!;
        const shown = root.querySelector<HTMLElement>('.set-head');
        const words = shown?.querySelector('.set-head__text');
        if (!shown || !words) return;
        const fresh = document.createElement('template');
        fresh.innerHTML = content;
        const next = fresh.content.querySelector<HTMLElement>('.set-head');
        const said = next?.querySelector('.set-head__text');
        if (!next || !said) return;
        shown.dataset.tone = next.dataset.tone;
        if (said.innerHTML === words.innerHTML) return;
        const held = words.contains(root.activeElement);
        words.innerHTML = said.innerHTML;
        if (held) words.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
    }

    initSelects() {
        const langSelect = this.shadowRoot!.getElementById('language-select') as any;
        if (langSelect) {
            const locales = i18n.getAvailableLocales();
            // Map to format expected by AppSelect
            langSelect.options = locales.map(l => ({
                value: l.code,
                label: `${l.flag} ${l.name}`
            }));

            langSelect.addEventListener('change', (e: CustomEvent) => {
                this.savePrefs({ language: e.detail });
            });
        }

        const unitSelect = this.shadowRoot!.getElementById('unit-system-select') as any;
        if (unitSelect) {
            unitSelect.options = [
                { value: 'metric', label: i18n.t('settings.unit_metric') },
                { value: 'imperial', label: i18n.t('settings.unit_imperial') }
            ];

            // Unlike the language or the theme, switching units changes nothing
            // on screen until a widget refreshes, so confirm the save.
            unitSelect.addEventListener('change', (e: CustomEvent) => {
                this.savePrefs({ unit_system: e.detail }, { notify: true });
            });
        }

        const monitoringIntervalSelect = this.shadowRoot!.getElementById('monitoring-interval') as any;
        if (monitoringIntervalSelect) {
            monitoringIntervalSelect.options = [
                // The server has always accepted 30 s as its floor; an outage is noticed at the next check, so a
                // shorter wait is the only way to hear of it sooner.
                { value: '30', label: i18n.t('settings.interval_30s') },
                { value: '60', label: i18n.t('settings.interval_1m') },
                { value: '300', label: i18n.t('settings.interval_5m') },
                { value: '600', label: i18n.t('settings.interval_10m') },
                { value: '1800', label: i18n.t('settings.interval_30m') },
            ];
            monitoringIntervalSelect.addEventListener('change', (e: CustomEvent) => {
                this.saveMonitoring({ interval_sec: parseInt(e.detail, 10) });
            });
        }


        const importFormatSelect = this.shadowRoot!.getElementById('import-format') as any;
        if (importFormatSelect) {
            importFormatSelect.options = [
                { value: 'auto', label: i18n.t('settings.import_auto') },
                { value: 'native', label: i18n.t('settings.import_native') },
                { value: 'homepage-services', label: 'Homepage — services.yaml' },
                { value: 'homepage-bookmarks', label: 'Homepage — bookmarks.yaml' },
                { value: 'dashy', label: 'Dashy — conf.yml' },
            ];
            importFormatSelect.value = this.importFormat;
            importFormatSelect.addEventListener('change', (e: CustomEvent) => {
                this.importFormat = e.detail;
            });
        }

        const failThresholdSelect = this.shadowRoot!.getElementById('fail-threshold') as any;
        if (failThresholdSelect) {
            failThresholdSelect.options = [
                { value: '1', label: '1' },
                { value: '2', label: '2' },
                { value: '3', label: '3' },
                { value: '5', label: '5' },
            ];
            failThresholdSelect.addEventListener('change', (e: CustomEvent) => {
                this.saveMonitoring({ fail_threshold: parseInt(e.detail, 10) });
            });
        }
    }

    updateBetaBadgeVisuals() {
        // Simple initialization of the toggle state
        setTimeout(() => {
            const toggle = this.shadowRoot!.getElementById('beta-updates-toggle-badge') as HTMLInputElement;
            if (toggle) {
                toggle.checked = this.prefs.beta_updates || false;
            }
        }, 0);
    }

    /** Whether the signed-in account is the administrator: the only one that can update the server. */
    private isAdministrator(): boolean {
        const role = userStore.getUser()?.role?.toLowerCase();
        return role === 'admin' || role === 'administrator';
    }

    private updateUpdateUI() {
        const root = this.shadowRoot!;
        const hero = root.getElementById('about-hero');
        const text = root.getElementById('about-hero-text');
        const act = root.getElementById('about-hero-act');
        if (hero && text && act) {
            const state = heroState(this.updateInfo, this.isAdministrator(), this.isCheckingUpdates);
            hero.dataset.state = state;
            text.innerHTML = heroTextHtml(state, this.version, this.updateInfo, aboutT);
            act.innerHTML = heroButtonHtml(state, aboutT);
        }
        // A newer version found is one more thing on the administrator's list.
        this.paintAbout();
    }
}

if (!customElements.get('settings-content')) {
    customElements.define('settings-content', SettingsContent);
}
