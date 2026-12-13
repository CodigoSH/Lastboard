import { apiService } from './apiService';
import type { RemoteReply } from '../widgets/core/remoteTelemetry';
import type { DiskUse, HealthPoint, ProcessUse } from '../widgets/core/telemetryView';

/**
 * One reading for a Server Health widget that points at another server: the three it always has, what else its
 * tile shows (`want`, by name) and, when asked for, the last hour.
 */
export function fetchRemoteStats(itemId: number, want = '', history = false): Promise<RemoteReply> {
    const query = [want && `want=${want}`, history && 'history=1'].filter(Boolean).join('&');
    return apiService.get<RemoteReply>(`/api/widget/${itemId}/remote-stats${query && `?${query}`}`);
}

/** The last hour of the machine Lastboard runs on. */
export function fetchHostHistory(): Promise<{ history: HealthPoint[] }> {
    return apiService.get('/api/server/history');
}

export interface HostProcesses { ok: boolean; processes?: ProcessUse[] }

export interface HostMore { ok: boolean; cores?: number[]; loads?: number[]; disks?: DiskUse[] }

/** Each core and every disk of the machine Lastboard runs on, for the views that draw them (`want`, by name). */
export function fetchHostMore(want: string): Promise<HostMore> {
    return apiService.get(`/api/server/more?want=${encodeURIComponent(want)}`);
}

/** The programs that use most of the processor of the machine Lastboard runs on, where it can see them. */
export function fetchHostProcesses(): Promise<HostProcesses> {
    return apiService.get('/api/server/processes');
}

/** The settings form's test: what is typed now, with the stored password unless a new one is typed. */
export function testRemoteStats(body: { id: number; config: Record<string, string>; password: string }): Promise<RemoteReply> {
    return apiService.post<RemoteReply>('/api/widget/remote-stats/test', body);
}
