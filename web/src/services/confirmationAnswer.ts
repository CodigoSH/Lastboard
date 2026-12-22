/** What a question put through SHOW_CONFIRMATION carries: the words, and who hears the answer. */
export interface ConfirmationAsk {
    title: string;
    message: string;
    confirmLabel?: string;
    /** It deletes something: the button that says yes is red. */
    destructive?: boolean;
    toggle?: unknown;
    onConfirm?: (on?: boolean) => void;
    onCancel?: () => void;
}

interface Dialog {
    confirm(title: string, message: string, confirmLabel?: string, destructive?: boolean): Promise<boolean>;
    confirmWithToggle(title: string, message: string, toggle: any, confirmLabel?: string, destructive?: boolean): Promise<{ confirmed: boolean; on: boolean }>;
}

/**
 * Puts a question to the dialog and passes the answer on. Whoever waits for it hears a no too: closed, cancelled,
 * or no dialog to ask in, so nothing is left waiting on a callback that never comes.
 */
export async function answerConfirmation(dialog: Dialog | null | undefined, ask: ConfirmationAsk): Promise<void> {
    const { title, message, toggle, confirmLabel, destructive, onConfirm, onCancel } = ask;
    if (!dialog) { onCancel?.(); return; }
    // With a toggle, the callback is told whether it was on.
    if (toggle) {
        const answer = await dialog.confirmWithToggle(title, message, toggle, confirmLabel, destructive);
        if (answer.confirmed) onConfirm?.(answer.on); else onCancel?.();
        return;
    }
    if (await dialog.confirm(title, message, confirmLabel, destructive)) onConfirm?.(); else onCancel?.();
}
