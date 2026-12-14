import { i18n } from '../../../services/i18n';
import { escapeHtml } from '../../../services/escape';
import { WIDGET_TITLE_MAX } from '../../../services/widgetTitle';

/**
 * Appearance controls (border color grid + border width segmented control).
 * Extracted here because it was duplicated verbatim in the generic form and the
 * docker form. Depends on i18n, so it is verified visually rather than via
 * snapshot.
 */
/**
 * The name a widget wears on its border, as the first field of its General tab —
 * where the widgets that always had a title kept it. Null leaves the field out:
 * only a widget has one to offer.
 */
export const widgetTitleField = (title: string | null): string => title === null ? '' : `
            <div class="field-group">
                <label for="widget-title">${i18n.t('widget.title_label')}</label>
                <input type="text" id="widget-title" maxlength="${WIDGET_TITLE_MAX * 2}" value="${escapeHtml(title)}" autocomplete="off" spellcheck="false">
                <small>${i18n.t('widget.title_hint')}</small>
            </div>`;

