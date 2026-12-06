import { afterAll, beforeAll, expect, test } from 'bun:test';
import { install, StandIns } from '../testing/standIns';

// A note deleted while its editor is still on the page is taken off the page by the deletion itself, and
// holds its unsaved text on the way out. What the demo forgets of the note has to come after that, or the
// page would warn of unsaved text for a note that no longer exists.

let browser: StandIns;
beforeAll(async () => {
    browser = install();
    await import('./dashboardStore');
    await new Promise(r => setTimeout(r, 2100));
});
afterAll(() => { browser.restore(); });

test('in the demo, the text an editor holds as the deletion takes it off the page is forgotten too', async () => {
    const { dashboardStore } = await import('./dashboardStore');
    const { noteDrafts } = await import('../widgets/core/noteDrafts');
    const { demoService } = await import('../services/demoService');
    const state = (dashboardStore as any).state;
    state.items = [{ id: 7, type: 'notepad', parent_id: null, x: 1, y: 1, w: 1, h: 1, content: '{}' }];
    // The editor of the note, still on the page with text not saved: it holds it when the list no longer has the note.
    const off = dashboardStore.subscribe(() => {
        if (!state.items.some((i: { id: number }) => i.id === 7)) noteDrafts.hold(7, { text: 'typed', note: {} as any });
    });
    const real = demoService.deleteItem;
    demoService.deleteItem = async () => {};
    const config = (globalThis as any).LASTBOARD_CONFIG;
    config.demo_mode = true;
    try {
        await dashboardStore.deleteItem(7);
    } finally {
        config.demo_mode = false;
        demoService.deleteItem = real;
        off();
    }
    expect(noteDrafts.take(7)).toBeUndefined();
});
