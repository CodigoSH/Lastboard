import { dashboardStore } from '../store/dashboardStore';
import { apiService } from './apiService';
import { dashboardService } from './dashboardService';
import { accessAllows } from './access';
import type { GridItem } from '../types';
import { userStore } from '../store/userStore';
import { OneAtATime, planStatusCheck, questionsKey, statusesFrom, type Chunk } from './statusPlan';

/**
 * StatusService
 * Periodically checks the health of bookmarks that have "Monitor Status" enabled,
 * painting their live status dots while the tab is open. This is independent of
 * the global 24/7 monitoring toggle: the dots always work per-bookmark, and 24/7
 * mode only adds backend history recording on top.
 */

const WAKE_DELAY_MS = 5000; // Time to wait after tab becomes visible before re-checking

/** The dots of a board that is only being looked at: nothing of it is kept. */
export async function statusesOf(items: GridItem[]): Promise<Map<number, 'up' | 'down' | undefined>> {
    const plan = planStatusCheck(items);
    const found = new Map<number, 'up' | 'down' | undefined>(plan.invalid.map(id => [id, 'down']));
    await Promise.all(plan.chunks.map(async chunk => {
        const answers: unknown = await dashboardService.checkHealthEach(chunk.urls, chunk.checks).catch(() => null);
        for (const { id, status } of statusesFrom(chunk, answers) ?? []) found.set(id, status);
    }));
    return found;
}

class StatusService {
    private unsubscribe: (() => void) | null = null;
    private interval: number | null = null;
    private wakeTimer: number | null = null;
    private checkFrequency = 60000 * 5; // Every 5 minutes
    private gate = new OneAtATime(() => this.run());

    start() {
        if (this.interval) return;

        // What the board on screen was last asked; null once it has to be asked again.
        let lastQuestions: string | null = null;

        this.unsubscribe = dashboardStore.subscribe((state) => {
            // A board being loaded arrives with no dots, whichever was there
            // before: the same one too, left for an empty one or for one that
            // had not arrived yet.
            if (state.loading) {
                lastQuestions = null;
                return;
            }
            const questions = questionsKey(state.items);
            // An edited bookmark may hold the answer to what it asked before.
            if (questions !== lastQuestions) {
                lastQuestions = questions;
                this.checkAll();
            }
        });

        this.interval = window.setInterval(() => {
            this.checkAll();
        }, this.checkFrequency);

        document.addEventListener('visibilitychange', this.onVisibilityChange);
    }

    stop() {
        if (this.interval) {
            clearInterval(this.interval);
            this.interval = null;
        }
        if (this.wakeTimer) {
            clearTimeout(this.wakeTimer);
            this.wakeTimer = null;
        }
        if (this.unsubscribe) {
            this.unsubscribe();
            this.unsubscribe = null;
        }
        document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }

    private onVisibilityChange = () => {
        if (document.visibilityState !== 'visible') return;

        if (this.wakeTimer) {
            clearTimeout(this.wakeTimer);
            this.wakeTimer = null;
        }

        // Wait for the network to stabilise after wake/suspend before checking
        this.wakeTimer = window.setTimeout(() => {
            this.wakeTimer = null;
            this.checkAll();
        }, WAKE_DELAY_MS);
    };

    /** Asks for a check; one runs at a time, and requests made meanwhile run once after it. */
    checkAll(): Promise<void> {
        return this.gate.request();
    }

    private async run(): Promise<void> {
        if (!navigator.onLine) return;
        const shared = dashboardStore.sharedBoard;
        if (shared) return this.runShared(shared.id);
        // The dots are an account permission; without it there is nothing to ask.
        if (!accessAllows(userStore.getUser(), 'watch_status')) return;

        const plan = planStatusCheck(dashboardStore.getState().items);

        // Only dots with nothing to show yet turn yellow; a known one keeps its colour
        // until the new answer replaces it.
        if (plan.pending.length) {
            dashboardStore.setItemStatuses(plan.pending.map(id => ({ id, status: 'pending' as const })));
        }
        if (plan.invalid.length) {
            dashboardStore.setItemStatuses(plan.invalid.map(id => ({ id, status: 'down' as const })));
        }

        // Groups are asked together, so a dead host holds back its own group only.
        await Promise.all(plan.chunks.map(async chunk => {
            // Only the server's list says anything about a service. A request that is
            // refused or lost, or that something in front of the server answers, does not.
            const answers: unknown = await dashboardService.checkHealthEach(chunk.urls, chunk.checks).catch(() => null);
            dashboardStore.setItemStatuses(statusesFrom(chunk, answers) ?? this.stillWaiting(chunk));
        }));
    }

    /** On a board somebody shared the server knows what to ask: whoever looks says only which board it is. */
    private async runShared(board: number): Promise<void> {
        const waiting = planStatusCheck(dashboardStore.getState().items).pending;
        dashboardStore.setItemStatuses(waiting.map(id => ({ id, status: 'pending' as const })));
        const answers = await apiService.get<Record<string, 'up' | 'down'>>(`/api/dashboards/${board}/statuses`).catch(() => null);
        if (dashboardStore.sharedBoard?.id !== board) return;
        dashboardStore.setItemStatuses(answers
            ? Object.entries(answers).map(([id, status]) => ({ id: Number(id), status }))
            : waiting.map(id => ({ id, status: undefined })));
    }

    /** The dots of a group left without an answer: the yellow ones go back to none, the rest stay. */
    private stillWaiting(chunk: Chunk) {
        const asked = new Set(chunk.ids.flat());
        return dashboardStore.getState().items
            .filter(item => item.status === 'pending' && asked.has(item.id))
            .map(item => ({ id: item.id, status: undefined }));
    }
}

export const statusService = new StatusService();
