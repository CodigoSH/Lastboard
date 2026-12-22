import { describe, expect, test } from 'bun:test';

// The browser decides how a dialog is closed, and none runs here, so what stands in its way is read from the source.
const source = await Bun.file(new URL('./UpdateModal.ts', import.meta.url)).text();
const handler = (name: string) => source.match(new RegExp(`private ${name} = [\\s\\S]*?\\n    \\};`))?.[0] ?? '';

describe('the window while the update runs', () => {
    // Chrome honours the refusal of `cancel` once: with a second Escape, or one with no click before it, it closed.
    test('is not left with Escape, however many times it is pressed', () => {
        expect(handler('onKey')).toMatch(/'Escape' && updateStore\.isBusy\(\)\) \{\s*ev\.preventDefault\(\);/);
        expect(handler('onCancel')).toContain('if (updateStore.isBusy()) e.preventDefault();');
    });

    test('comes back if the browser closes it anyway', () => {
        expect(handler('onClose')).toContain('if (updateStore.isBusy()) this.dialog?.showModal();');
        expect(source).toContain("this.dialog.addEventListener('close', this.onClose);");
    });
});
