import type { Look } from '../../services/widgetLook';
import type { Pair } from '../shell/limits';

/**
 * A service widget as the server describes it: what a service asks for, shows
 * and does (its schema), and one reading of it (a view made of blocks). These
 * mirror internal/web/services/service.go; every label is a translation key,
 * numbers are numbers and times are Unix milliseconds.
 */

export interface Choice { value: string; label: string; wide?: boolean }

export interface Field {
    key: string;
    kind: 'text' | 'secret' | 'select' | 'number';
    label: string;
    hint?: string;
    default?: string;
    choices?: Choice[];
    optional?: boolean;
    /** A choice about what is shown, drawn in that group of "what to show". */
    group?: string;
}

export interface Option { key: string; label: string; group: string; default: boolean }

export interface Confirm { title: string; text: string; forever?: string; button: string }

export interface Action {
    id: string;
    label: string;
    icon?: 'pause' | 'play' | string;
    accent?: boolean;
    choices?: Choice[];
    menu?: string;
    duration?: boolean;
    toggle?: boolean;
    option?: string;
    confirm?: Confirm;
    busy?: string;
    done?: string;
}

export interface Schema {
    id: string;
    name: string;
    icon: string;
    url_hint: string;
    fields: Field[] | null;
    options: Option[] | null;
    actions: Action[] | null;
    refresh: number[] | null;
    refresh_default: number;
    toggles_title?: string;
}

export interface KPI {
    key: string;
    label: string;
    value: number | null;
    unit?: string;
    decimals?: number;
    tone?: string;
    arrow?: 'down' | 'up' | string;
    share?: number | null;
    /** Only on a full tile: a smaller one shows the figures without it. */
    full?: boolean;
}

export interface Series { label: string; tone?: string; unit?: string; points: (number | null)[];
    /** The figure these points are the past of. */
    of?: string;
}
export interface Chart { key: string; kind: 'bars' | 'lines' | string; title: string; times: number[]; series: Series[];
    /** Readings that do not count from zero (a temperature): drawn between their lowest and their highest. */
    fit?: boolean;
    /** What is to come and not what was: the first reading is now. */
    ahead?: boolean;
    /** How its owner wants it drawn, when not as `kind` says. */
    as?: Look['chart'];
    /** A share (0–100) drawn as faint bars behind the rest, on a scale of its own: the chance of rain under a temperature. */
    under?: Series;
    /** Where its first series turns amber and red, on the chart's own scale: a line across it, where its owner wants one. */
    limit?: Pair;
}
export interface ListItem { label: string; value: number }
export interface List { key: string; title: string; tone?: string; items: ListItem[] }
export interface TableRow { label: string; unit?: string; decimals?: number; values: (number | null)[] }
export interface Table { key: string; columns: string[]; rows: TableRow[] }
export interface Runs { title: string; total: number; failed: number; marks: boolean[] }
export interface Fact { label: string; value: number }
export interface Status { tone: 'ok' | 'warn' | 'busy' | string; text: string; until?: number; at?: number; facts?: Fact[] }

export interface View {
    kpis?: KPI[];
    charts?: Chart[];
    lists?: List[];
    table?: Table;
    runs?: Runs;
    status: Status;
    note?: string;
    actions?: string[];
    toggles?: Record<string, boolean>;
    link?: string;
}

/** What the server answers for a reading, a test or an action. */
export interface ServiceReply { ok: boolean; error?: string; view?: View }

/** The part of a widget's content that says which service it reads and how. */
export interface ServiceContent {
    widgetId: 'service';
    service?: string;
    url?: string;
    values?: Record<string, string>;
    show?: Record<string, boolean>;
    /** Seconds between readings. */
    interval?: number;
    /** The service's icon, kept so the board can draw it on the pill without asking. */
    icon?: string;
    title?: string;
    /** On a board somebody else shared: the server reads it for whoever looks, and says how it is drawn. */
    shared?: boolean;
}
