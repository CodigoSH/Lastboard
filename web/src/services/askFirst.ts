/** Puts a question in the house's confirmation window. With no window to ask in, the answer is no. */
export async function askFirst(title: string, message: string, confirmLabel: string): Promise<boolean> {
    const modal = document.querySelector('confirmation-modal') as
        { confirm(title: string, message: string, confirmLabel: string): Promise<boolean> } | null;
    return modal ? modal.confirm(title, message, confirmLabel) : false;
}
