import { i18n } from '../../../services/i18n';
import { escapeHtml as esc } from '../../../services/escape';
import { telemetryInterval } from '../../../widgets/core/telemetryInterval';
import { MARKDOWN_PARTS, noteFontSize, noteShows } from '../../../widgets/shell/noteFrame';
import { apiShows, resolveViewMode, rowsOf, type ApiPart } from '../../../widgets/core/apiView';
import { metricsOf, telemetryShows, type TelemetryPart } from '../../../widgets/core/telemetryView';
import type { ClockZone } from '../../../widgets/core/clockView';
import { monitorShows, type MonitorPart } from '../../../widgets/core/monitorView';
import { showsForecast, weatherShows, type WeatherPart } from '../../../widgets/core/weatherView';
import { dockerShows, type DockerPart } from '../../../services/dockerWidget';
import { proxmoxShows, type ProxmoxPart } from '../../../services/proxmoxWidget';
import { telemetrySourceTemplate } from './TelemetrySourceForm';

/**
 * The General tab of each widget whose form is plain markup: one function per
 * widget, from the widget's saved content to its HTML. The forms that load
 * hosts or machines before they can draw (Docker, Proxmox, Monitoring) stay on
 * the modal, which owns that loading.
 *
 * Depends on i18n, so it is checked in the browser rather than by snapshot.
 */

/** Any value that ends up inside an attribute, escaped as text. */
const attr = (v: unknown): string => esc(String(v));

export function clockForm(content: any): string {
    const city = content.city || '';
    return `
        <div class="field-group">
            <label>${i18n.t('widget.clock.city')}</label>
            <div class="input-row">
                <input type="text" id="clock-city" value="${esc(city)}" placeholder="${i18n.t('widget.clock.city_placeholder')}"/>
                <app-button variant="ghost" id="clock-search-btn">${i18n.t('widget.weather.search')}</app-button>
            </div>
            <small>${i18n.t('widget.clock.city_desc')}</small>
        </div>

        <div class="field-group" id="clock-results-container" style="display:none;">
            <label>${i18n.t('widget.weather.results')}</label>
            <div id="clock-results" class="weather-results"></div>
        </div>
    `;
}

export function weatherForm(content: any): string {
    const city = content.city || '';
    const lat = content.latitude || '';
    const lon = content.longitude || '';
    const forecastDays = content.forecastDays || 5;
    return `
        <div class="field-group">
            <label>${i18n.t('widget.weather.city')}</label>
            <div class="input-row">
                <input type="text" id="weather-city" value="${esc(city)}" placeholder="${i18n.t('widget.weather.city_placeholder')}"/>
                <app-button variant="ghost" id="weather-search-btn">${i18n.t('widget.weather.search')}</app-button>
            </div>
            <small>${i18n.t('widget.weather.city_desc')}</small>
        </div>

        <div class="field-group" id="weather-results-container" style="display:none;">
            <label>${i18n.t('widget.weather.results')}</label>
            <div id="weather-results" class="weather-results"></div>
        </div>

        <div class="field-group">
            <label>${i18n.t('widget.weather.coordinates')}</label>
            <div class="input-row">
                <input type="number" id="weather-lat" value="${attr(lat)}" placeholder="${i18n.t('general.latitude')}" step="0.0001" />
                <input type="number" id="weather-lon" value="${attr(lon)}" placeholder="${i18n.t('general.longitude')}" step="0.0001" />
            </div>
        </div>

        <div class="field-group row-aligned" id="weather-days-row">
            <label>${i18n.t('widget.weather.forecast_days')}</label>
            <div class="stepper-wrap">
                <button type="button" class="stepper-btn" id="weather-days-dec">&minus;</button>
                <input type="number" id="weather-days" value="${attr(forecastDays)}" min="1" max="6" />
                <button type="button" class="stepper-btn" id="weather-days-inc">+</button>
            </div>
        </div>
    `;
}

/* ---- What to show: the same groups with a pill the services have ---- */

/** `from`: the sources of Server Health that have it; the others do not offer it. */
const check = (id: string, label: string, on: boolean, from = ''): string =>
    `<label class="svc-ck"${from && ` data-for="${from}"`}><input type="checkbox" class="tick" id="${id}"${on ? ' checked' : ''}>${esc(i18n.t(label))}</label>`;

const group = (title: string, body: string): string =>
    `<fieldset class="svc-grp"><legend>${esc(i18n.t(title))}</legend>${body}</fieldset>`;

const checks = (...boxes: string[]): string => `<div class="svc-checks">${boxes.join('')}</div>`;

/** The foot: a switch for all of it, and what it says. */
const footGroup = (id: string, on: boolean, boxes: string[], hint = 'widget.show_foot_hint'): string =>
    group('widget.service.group_foot', checks(check(id, 'widget.show_foot', on).replace('svc-ck', 'svc-ck whole'), ...boxes)
        + (hint && `<small class="svc-hint">${esc(i18n.t(hint))}</small>`));

/** The weather's figures, each with its own box, in the order they are drawn. */
const FIGURE_PARTS = ['feels', 'wind', 'humidity', 'rain', 'rain_mm', 'uv', 'pressure', 'visibility', 'dew', 'air'] as const satisfies readonly WeatherPart[];

export function weatherShowForm(content: any): string {
    const part = (p: WeatherPart, label: string) => check(`weather-show-${p}`, label, weatherShows(content, p));
    return `<div class="svc-form">
        ${group('widget.service.group_figures', checks(part('high_low', 'widget.weather.max_min'),
            ...FIGURE_PARTS.map(p => part(p, `widget.weather.${p}`)))
            + `<div class="svc-row">${esc(i18n.t('widget.weather.air_index'))} <app-select id="weather-air-index" value="${attr(content.air_index === 'us' ? 'us' : 'eu')}"></app-select></div>`)}
        ${group('widget.service.group_chart', checks(part('hourly', 'widget.weather.show_hourly')))}
        ${group('widget.service.group_lists', checks(check('weather-forecast', 'widget.weather.show_forecast', showsForecast(content))))}
        ${group('widget.weather.group_sky', checks(part('backdrop', 'widget.weather.show_backdrop'), part('colour', 'widget.weather.show_colour'))
            + `<small class="svc-hint">${esc(i18n.t('widget.weather.sky_hint'))}</small>`)}
        ${group('widget.weather.group_units', `<div class="svc-units">${(['temp', 'wind', 'rain'] as const).map(k =>
            `<label>${esc(i18n.t(`widget.weather.unit_${k}`))}</label><app-select id="weather-unit-${k}" value="${attr(content.units?.[k] ?? '')}"></app-select>`).join('')}</div>`
            + `<small class="svc-hint">${esc(i18n.t('widget.weather.units_hint'))}</small>`)}
        ${footGroup('weather-show-foot', weatherShows(content, 'foot'), [part('sky', 'widget.weather.show_sky'), part('sun', 'widget.weather.show_sun')], '')}
        <small class="svc-hint">${i18n.t('widget.show_size_hint')}</small>
    </div>`;
}

export function clockShowForm(content: any): string {
    return `<div class="svc-form">
        ${group('widget.clock.name', checks(check('clock-seconds', 'widget.clock.show_seconds', content.showSeconds === true),
            check('clock-date', 'widget.clock.show_date', content.showDate !== false),
            check('clock-show-city', 'widget.clock.show_city', content.showCity !== false),
            check('clock-12h', 'widget.clock.use_12h', !!content.hour12))
            + `<div class="svc-units"><label for="clock-date-format">${esc(i18n.t('widget.clock.date_format'))}</label><app-select id="clock-date-format" value="${attr(content.date_format ?? '')}"></app-select>`
            + `<label for="clock-face">${esc(i18n.t('widget.clock.face'))}</label><app-select id="clock-face" value="${attr(content.face ?? '')}"></app-select></div>`)}
        ${group('widget.clock.group_sky', checks(check('clock-backdrop', 'widget.clock.show_backdrop', content.backdrop === true))
            + `<small class="svc-hint">${esc(i18n.t('widget.clock.sky_hint'))}</small>`)}
        ${group('widget.clock.countdown', `<div class="svc-units"><label for="clock-countdown-at">${esc(i18n.t('widget.clock.countdown_at'))}</label>`
            + `<input type="datetime-local" id="clock-countdown-at" value="${attr(content.countdown?.at ?? '')}"/></div>`
            + checks(check('clock-countdown-yearly', 'widget.clock.countdown_yearly', content.countdown?.yearly === true))
            + `<small class="svc-hint">${esc(i18n.t('widget.clock.countdown_hint'))}</small>`)}
        ${footGroup('clock-foot', content.showFoot !== false, [check('clock-sun', 'widget.weather.show_sun', !!content.showSun)], '')}
        ${group('widget.clock.other_zones', `
            <div id="clock-zones" class="zone-list"></div>
            <div class="field-group" id="clock-zone-add"><div class="input-row">
                <input type="text" id="clock-zone-city" placeholder="${esc(i18n.t('widget.clock.city_placeholder'))}" aria-label="${esc(i18n.t('widget.clock.city'))}"/>
                <app-button variant="ghost" id="clock-zone-search-btn">${i18n.t('widget.weather.search')}</app-button>
            </div></div>
            <div id="clock-zone-results-container" style="display:none;"><div id="clock-zone-results" class="weather-results"></div></div>
            <small class="svc-hint">${i18n.t('widget.clock.zones_hint')}</small>`)}
        <small class="svc-hint">${i18n.t('widget.show_size_hint')}</small>
    </div>`;
}

export function monitorShowForm(content: any): string {
    const part = (p: MonitorPart, label: string) => check(`monitor-show-${p}`, label, monitorShows(content, p));
    return `<div class="svc-form">
        ${group('widget.service.group_figures', checks(part('summary', 'widget.monitor.show_counts'),
            part('uptime', 'monitorpage.kpi_availability'), part('latency', 'widget.monitor.avg_latency')))}
        ${group('widget.service.group_lists', checks(part('services', 'widget.monitor.show_services'), part('beats', 'widget.monitor.show_beats'),
            part('row_latency', 'monitor.latency'), part('row_uptime', 'monitorpage.sort_uptime'), part('down_first', 'widget.monitor.show_down_first')))}
        ${footGroup('monitor-show-foot', monitorShows(content, 'foot'), [part('incident', 'widget.monitor.show_outage'), check('w-see-all', 'widget.show_see_all', content.showAll !== false)])}
        <small class="svc-hint">${i18n.t('widget.show_size_hint')}</small>
    </div>`;
}

const eachRow = (reading: string): string => i18n.t('widget.infra.row_reading', { name: i18n.t(reading) });

export function dockerShowForm(content: any): string {
    const part = (p: DockerPart, label: string) => check(`docker-show-${p}`, label, dockerShows(content, p));
    return `<div class="svc-form">
        ${group('widget.service.group_figures', checks(part('running', 'widget.running_label'), part('cpu', 'widget.telemetry.cpu'),
            part('mem', 'widget.telemetry.ram'), part('images', 'dockerpage.storage_images')))}
        ${group('widget.service.group_lists', checks(part('containers', 'docker.containers'), part('row_cpu', eachRow('widget.telemetry.cpu')),
            part('row_mem', eachRow('widget.telemetry.ram')), part('stopped_first', 'widget.infra.stopped_first')))}
        ${group('widget.service.group_actions', `${checks(part('start_stop', 'widget.infra.start_stop'), part('restart', 'docker.action_restart'),
            part('logs', 'widget.docker.view_logs'))}<small class="svc-hint">${i18n.t('widget.infra.actions_hint')}</small>`)}
        ${footGroup('docker-show-foot', dockerShows(content, 'foot'), [part('notice', 'widget.infra.notice'), check('w-see-all', 'widget.show_see_all', content.showAll !== false)])}
        <small class="svc-hint">${i18n.t('widget.show_size_hint')}</small>
    </div>`;
}

export function proxmoxShowForm(content: any): string {
    const part = (p: ProxmoxPart, label: string) => check(`proxmox-show-${p}`, label, proxmoxShows(content, p));
    return `<div class="svc-form">
        ${group('widget.service.group_figures', checks(part('cpu', 'widget.telemetry.cpu'), part('mem', 'widget.telemetry.ram'),
            part('disk', 'widget.proxmox.disk'), part('running', 'widget.running_label')))}
        ${group('widget.service.group_lists', checks(part('nodes', 'proxmox.nodes'), part('machines', 'proxmox.machines'),
            part('row_cpu', eachRow('widget.telemetry.cpu')), part('row_mem', eachRow('widget.telemetry.ram')),
            part('row_disk', eachRow('widget.proxmox.disk')), part('stopped_first', 'widget.infra.stopped_first')))}
        ${group('widget.service.group_actions', `${checks(part('start_stop', 'widget.infra.start_stop'), part('restart', 'docker.action_restart'))}
            <small class="svc-hint">${i18n.t('widget.infra.actions_hint')}</small>`)}
        ${footGroup('proxmox-show-foot', proxmoxShows(content, 'foot'), [part('notice', 'widget.infra.notice'), check('w-see-all', 'widget.show_see_all', content.showAll !== false)])}
        <small class="svc-hint">${i18n.t('widget.show_size_hint')}</small>
    </div>`;
}

export function apiShowForm(content: any): string {
    const part = (p: ApiPart, label: string) => check(`api-show-${p}`, label, apiShows(content, p));
    return `<div class="svc-form">
        <div id="api-show-figures-group">${group('widget.service.group_figures', `${checks(part('figures', 'widget.service.group_figures'), part('history', 'widget.api.show_history'))}
            <small class="svc-hint">${i18n.t('widget.api.show_history_hint')}</small>`)}</div>
        <div id="api-show-list-group">${group('widget.service.group_lists', `${checks(part('list', 'widget.api.show_list'))}
            <div class="svc-row">${esc(i18n.t('widget.service.rows'))} <app-select id="api-rows" value="${attr(rowsOf(content))}"></app-select></div>`)}</div>
        ${footGroup('api-show-foot', apiShows(content, 'foot'), [part('updated', 'widget.api.show_updated'), part('link', 'widget.api.show_link')])}
        <small class="svc-hint">${i18n.t('widget.show_size_hint')}</small>
    </div>`;
}

/** The other zones a clock has, each with the grip it is arranged by and its way out. */
export function zoneRows(zones: ClockZone[], grip: string): string {
    const arrange = esc(i18n.t('widget.drag_to_arrange'));
    return zones.map((z, i) => `<div class="zone-row" data-zone="${i}"><span class="row-grip" role="button" tabindex="0" aria-label="${arrange}" title="${arrange}">${grip}</span><span class="zone-city">${esc(z.city)}</span>
        <button type="button" class="zone-remove" data-zone="${i}" aria-label="${esc(`${i18n.t('general.delete')}: ${z.city}`)}">×</button></div>`).join('');
}

export function telemetryForm(content: any): string {
    const interval = telemetryInterval(content.interval);
    return `
        ${telemetrySourceTemplate(content)}
        <div class="field-group row-aligned">
            <label>${i18n.t('widget.telemetry.update_interval')}</label>
            <app-select id="telemetry-interval" value="${attr(interval)}"></app-select>
        </div>
    `;
}

export function telemetryShowForm(content: any): string {
    const metric = (m: 'cpu' | 'ram' | 'temp') => check(`metric-${m}`, `widget.telemetry.${m}`, metricsOf(content).includes(m));
    const part = (p: TelemetryPart, label: string, from = '') => check(`telemetry-show-${p}`, label, telemetryShows(content, p), from);
    const more = 'local glances netdata';
    return `<div class="svc-form">
        ${group('widget.service.group_figures', `${checks(metric('cpu'), metric('ram'), metric('temp'), part('disk', 'server_info.disk', more),
            part('load', 'widget.telemetry.load', more), part('net', 'widget.telemetry.network', more))}
            <small class="svc-hint">${i18n.t('widget.telemetry.metrics_hint')}</small>`)}
        ${group('widget.service.group_chart', checks(part('history', 'widget.telemetry.last_hour')))}
        <div class="remote-fields" data-for="local glances">${group('widget.service.group_lists', `${checks(part('processes', 'widget.telemetry.processes_title'))}
            <small class="svc-hint">${i18n.t('widget.telemetry.processes_hint')}</small>`)}</div>
        ${footGroup('telemetry-show-name', telemetryShows(content, 'name'), [])}
        <small class="svc-hint">${i18n.t('widget.show_size_hint')}</small>
    </div>`;
}

/** Notepad and Markdown are written in the widget itself: their General tab holds how they look, and points the way. */
export function writtenInPlaceForm(content: any): string {
    const own = content.widgetId === 'notepad' ? `
        <div class="field-group row-aligned">
            <label>${i18n.t('widget.note.toolbar')}</label>
            <app-select id="note-toolbar"></app-select>
        </div>` : `
        <div class="svc-checks">${MARKDOWN_PARTS.map(p =>
            `<label class="svc-ck"><input type="checkbox" class="tick" id="note-show-${p}"${noteShows(content, p) ? ' checked' : ''}>${i18n.t(`widget.note.show_${p}`)}</label>`).join('')}</div>`;
    return `
        <div class="field-group row-aligned">
            <label>${i18n.t('widget.note.font_size')}</label>
            <app-select id="note-font" value="${attr(noteFontSize(content.fontSize))}"></app-select>
        </div>${own}
    `;
}

export function apiForm(content: any): string {
    const url = content.url || '';
    const method = content.method || 'GET';
    const refreshSec = content.refreshSec || 60;
    const arrayPath = content.arrayPath || '';
    const viewMode = resolveViewMode(content);
    const preset = content.preset || '';
    const baseUrl = content.baseUrl || '';
    const apiExtra = content.apiExtra || '';
    const headerNames: string[] = Array.isArray(content.secret_headers) ? content.secret_headers : [];
    const headerRows = Array.from({ length: Math.max(3, headerNames.length) }, (_, n) => `
        <div class="header-row">
            <input type="text" class="api-header-name" value="${esc(headerNames[n] || '')}" placeholder="X-Api-Key" spellcheck="false" autocomplete="off" aria-label="${i18n.t('widget.api.header_name')}" />
            <input type="password" class="api-header-value" value="" spellcheck="false" autocomplete="new-password" data-secret aria-label="${i18n.t('widget.api.header_value')}" />
        </div>`).join('');
    const asText = (fields: any) => (Array.isArray(fields) ? fields : [])
        .map((m: any) => `${m.label || ''} = ${m.path || ''}${m.format ? ' | ' + m.format : ''}`).join('\n');

    return `
        <div class="field-group row-aligned">
            <label>${i18n.t('widget.api.preset_label') || 'Service'}</label>
            <app-select id="api-preset" value="${esc(preset)}"></app-select>
        </div>

        <div id="api-simple" style="display:${preset ? 'block' : 'none'}">
            <div class="svc-offer" id="api-service-offer" hidden>
                <span id="api-service-offer-text"></span>
                <app-button variant="ghost" id="api-service-convert">${i18n.t('widget.api.convert_button')}</app-button>
            </div>
            <div class="field-group">
                <label>${i18n.t('widget.api.base_url_label') || 'Base URL'}</label>
                <input type="text" id="api-baseurl" value="${esc(baseUrl)}" placeholder="http://10.0.0.5:8080" />
                <small>${i18n.t('widget.api.base_url_hint') || 'Just the address of the service — the rest is filled in for you.'}</small>
            </div>
            <div class="field-group" id="api-key-group">
                <label id="api-key-label">${i18n.t('widget.api.key_apikey') || 'API Key'}</label>
                <input type="password" id="api-key" value="" spellcheck="false" autocomplete="new-password" data-secret />
                <small id="api-key-hint"></small>
            </div>
            <div class="field-group" id="api-extra-group" style="display:none">
                <label id="api-extra-label"></label>
                <input type="text" id="api-extra" value="${esc(apiExtra)}" spellcheck="false" placeholder="" />
                <small id="api-extra-hint"></small>
            </div>
        </div>

        <div id="api-advanced" class="field-grid" style="display:${preset ? 'none' : 'grid'}">
            <div class="field-group field-span">
                <label>${i18n.t('widget.api.url_label') || 'Endpoint URL'}</label>
                <input type="text" id="api-url" value="${esc(url)}" placeholder="http://10.0.0.5/admin/api.php?summary" />
                <small>${i18n.t('widget.api.url_hint') || 'The server fetches this JSON URL for you (reaches private IPs, no CORS).'}</small>
            </div>
            <div class="field-group row-aligned">
                <label>${i18n.t('widget.api.method_label') || 'Method'}</label>
                <app-select id="api-method" value="${attr(method)}"></app-select>
            </div>
            <div class="field-group row-aligned">
                <label>${i18n.t('widget.api.view_label') || 'View'}</label>
                <app-select id="api-view" value="${attr(viewMode)}"></app-select>
            </div>
            <div class="field-group">
                <label>${i18n.t('widget.api.headers_label') || 'Headers'}</label>
                <div id="api-header-rows" class="header-rows">${headerRows}</div>
                <small>${i18n.t('widget.api.headers_hint')}</small>
            </div>
            <div class="field-group">
                <label>${i18n.t('widget.api.fields_label') || 'Fields'}</label>
                <textarea class="field-textarea" id="api-fields" rows="4" spellcheck="false" placeholder="Queries = dns_queries_today | number&#10;Blocked = ads_percentage_today | percent">${esc(asText(content.mappings))}</textarea>
                <small>${i18n.t('widget.api.fields_hint') || 'One per line: "Label = path". Path is dot/bracket (a.b[0].c). Optional "| number|bytes|percent".'}</small>
            </div>
            <div class="field-group field-span" id="api-array-group" style="display:${viewMode === 'list' ? 'flex' : 'none'}">
                <label>${i18n.t('widget.api.array_label') || 'List array'}</label>
                <input type="text" id="api-array" value="${esc(arrayPath)}" placeholder="queue.records" />
                <small>${i18n.t('widget.api.array_hint_list') || 'Path to the array to list. The fields below are then relative to each item.'}</small>
            </div>
            <div class="field-group field-span" id="api-figures-group" style="display:${viewMode === 'list' ? 'flex' : 'none'}">
                <label>${i18n.t('widget.api.figures_label')}</label>
                <textarea class="field-textarea" id="api-figures" rows="2" spellcheck="false" placeholder="Total = total | number">${esc(asText(content.figures))}</textarea>
                <small>${i18n.t('widget.api.figures_hint')}</small>
            </div>
            <div class="field-group row-aligned field-span">
                <label>${i18n.t('widget.api.refresh_label') || 'Refresh'}</label>
                <app-select id="api-refresh" value="${attr(refreshSec)}"></app-select>
            </div>
        </div>
    `;
}

export function sectionForm(content: any): string {
    return `
        <div class="field-group">
            <label>${i18n.t('bookmark.label')}</label>
            <div class="input-row">
                <input type="text" id="section-title" value="${esc(content.title || '')}" placeholder="${i18n.t('section.placeholder_title')}" />
            </div>
            <small>${i18n.t('section.leave_empty')}</small>
        </div>
    `;
}

/** The widgets whose General tab is one of the forms above, by widget id. */
export const PLAIN_FORMS: ReadonlyMap<string, (content: any) => string> = new Map([
    ['clock', clockForm],
    ['weather', weatherForm],
    ['telemetry', telemetryForm],
    ['notepad', writtenInPlaceForm],
    ['markdown', writtenInPlaceForm],
    ['api', apiForm],
]);

/** The "What to show" tab of the widgets that have one. */
export const SHOW_FORMS: ReadonlyMap<string, (content: any) => string> = new Map([
    ['api', apiShowForm],
    ['clock', clockShowForm],
    ['docker', dockerShowForm],
    ['monitor', monitorShowForm],
    ['proxmox', proxmoxShowForm],
    ['telemetry', telemetryShowForm],
    ['weather', weatherShowForm],
]);
