import { describe, expect, test } from 'bun:test';
import { answerConfirmation } from './confirmationAnswer';

const dialog = (answer: boolean, on = false) => ({
    confirm: async () => answer,
    confirmWithToggle: async () => ({ confirmed: answer, on: answer && on }),
});

describe('the answer to a confirmation', () => {
    test('a yes calls back the yes, and only that', async () => {
        const heard: string[] = [];
        await answerConfirmation(dialog(true), { title: 't', message: 'm', onConfirm: () => heard.push('yes'), onCancel: () => heard.push('no') });
        expect(heard).toEqual(['yes']);
    });

    test('a no, or a dialog closed, is heard as a no', async () => {
        const heard: string[] = [];
        await answerConfirmation(dialog(false), { title: 't', message: 'm', onConfirm: () => heard.push('yes'), onCancel: () => heard.push('no') });
        expect(heard).toEqual(['no']);
    });

    test('with no dialog to ask in, the answer is no', async () => {
        const heard: string[] = [];
        await answerConfirmation(null, { title: 't', message: 'm', onConfirm: () => heard.push('yes'), onCancel: () => heard.push('no') });
        expect(heard).toEqual(['no']);
    });

    test('a switch is passed on with a yes, and a no is still heard', async () => {
        const heard: unknown[] = [];
        const ask = { title: 't', message: 'm', toggle: { label: 'x' }, onConfirm: (on?: boolean) => heard.push(on), onCancel: () => heard.push('no') };
        await answerConfirmation(dialog(true, true), ask);
        await answerConfirmation(dialog(false, true), ask);
        expect(heard).toEqual([true, 'no']);
    });

    test('whoever asks without listening for a no is not troubled by one', async () => {
        await answerConfirmation(dialog(false), { title: 't', message: 'm' });
        await answerConfirmation(null, { title: 't', message: 'm' });
    });
});
