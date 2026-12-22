import css from './Button.css' with { type: 'text' };
import { i18n } from '../../../services/i18n';

/** What a screen reader is told of the button: written on the element, said by the button inside it. */
const SAID = ['aria-label', 'aria-expanded'];

class AppButton extends HTMLElement {
    static get observedAttributes() {
        return ['variant', 'disabled', ...SAID];
    }

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
    }

    connectedCallback() {
        this.render();
        // The button inside is off, but a click on a disabled one lands on this element, so it is stopped here,
        // before anything listening on the element sees it: a button that is off does nothing.
        this.addEventListener('click', (e) => {
            if (this.isOff()) {
                e.stopImmediatePropagation();
                e.preventDefault();
            }
        }, true);
        this.addEventListener('click', this.handleClick.bind(this));
    }

    private isOff(): boolean {
        return this._loading || this.hasAttribute('disabled');
    }

    handleClick() {
        if (this.getAttribute('type') === 'submit') {
            // Manually find parent form and submit
            const form = this.closest('form');
            if (form) {
                // Use requestSubmit to trigger validation and 'submit' event
                // (form.submit() bypasses both)
                if (form.requestSubmit) {
                    form.requestSubmit();
                } else {
                    form.submit();
                }
            }
        }
    }

    attributeChangedCallback(name: string) {
        // Written in place: drawing again would take the keyboard off the button that was just pressed.
        if (SAID.includes(name)) this.say();
        else this.render();
    }

    private say() {
        const button = this.shadowRoot!.querySelector('button');
        for (const name of SAID) {
            const value = this.getAttribute(name);
            if (value === null) button?.removeAttribute(name);
            else button?.setAttribute(name, value);
        }
    }

    private _loading: boolean = false;

    set loading(v: boolean) {
        this._loading = v;
        this.render();
    }

    get loading() {
        return this._loading;
    }

    render() {
        const variant = this.getAttribute('variant') || 'ghost';
        // Simple loading text replacement for now
        const content = this._loading ? i18n.t('general.loading') : '<slot></slot>';
        const off = this.isOff();

        this.shadowRoot!.innerHTML = `
            <style>${css}</style>
            <button class="btn btn--${variant}" ${off ? 'disabled' : ''}>
                ${content}
            </button>
        `;
        this.say();
    }
}

if (!customElements.get('app-button')) {
    customElements.define('app-button', AppButton);
}

