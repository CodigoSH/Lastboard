import { i18n } from './i18n';
import { apiService } from './apiService';
import type { Schema, ServiceContent, ServiceReply } from '../widgets/service/serviceTypes';
import { spanUnit } from '../widgets/service/serviceView.template';

/**
 * The service widget's calls. The page names the widget; the server reads its
 * address, configuration and credential, so none of them travel from here
 * except a credential just typed into the settings to try it.
 */

let schemas: Promise<Schema[]> | null = null;

/** What every service asks for, shows and does. Asked once a page load: it changes with the program, not the board. */
export function serviceSchemas(): Promise<Schema[]> {
    if (!schemas) {
        schemas = apiService.get<Schema[]>('/api/services').then(list => (Array.isArray(list) ? list : []));
        // A failed answer is not kept: the next widget asks again.
        schemas.catch(() => { schemas = null; });
    }
    return schemas;
}

export async function serviceSchema(id: string | undefined): Promise<Schema | undefined> {
    if (!id) return undefined;
    return (await serviceSchemas()).find(s => s.id === id);
}

export function readService(itemId: number): Promise<ServiceReply> {
    return apiService.get<ServiceReply>(`/api/widget/${itemId}/service`);
}

/** The settings' test: what is in the form now, with the saved credential unless one is typed. */
export function testService(body: { id: number; config: Partial<ServiceContent>; secrets: Record<string, string> }): Promise<ServiceReply> {
    return apiService.post<ServiceReply>('/api/widget/service/test', body);
}

/** What the service has to choose from, for the settings only it can fill. */
export function serviceChoices(body: { id: number; config: Partial<ServiceContent>; secrets: Record<string, string> }): Promise<ServiceReply> {
    return apiService.post<ServiceReply>('/api/widget/service/choices', body);
}

export function actOnService(itemId: number, action: string, value: string, on?: string): Promise<ServiceReply> {
    return apiService.post<ServiceReply>(`/api/widget/${itemId}/service/action`, { action, value, on });
}

/** A span of time in one short unit, as the widget says it: "34 s", "42 min", "8 h", "2 d". */
export function shortSpan(seconds: number): string {
    const [value, unit] = spanUnit(seconds);
    return i18n.formatNumber(value, { style: 'unit', unit, unitDisplay: 'short' });
}
