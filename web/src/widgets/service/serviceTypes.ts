import type { Look } from '../../services/widgetLook';
import type { Pair } from '../shell/limits';

/**
 * A service widget as the server describes it: what a service asks for, shows
 * and does (its schema), and one reading of it (a view made of blocks). These
 * mirror internal/web/services/service.go; every label is a translation key,
 * numbers are numbers and times are Unix milliseconds.
 */

export interface Choice { value: string; label: string; wide?: boolean;
    /** Said beside it in a list of things ("VM 100"). */
    note?: string;
    /** How it is now, after the note. */
    says?: RowValue;
}

export interface Field {
    key: string;
    /** A "pick" is a list of the service's things, to hide, name and order: its value is a Picked, as JSON. */
    kind: 'text' | 'secret' | 'select' | 'number' | 'pick';
    label: string;
    hint?: string;
    default?: string;
    choices?: Choice[];
    optional?: boolean;
    /** A choice about what is shown, drawn in that group of "what to show". */
    group?: string;
    /** Of a list, only the ones chosen are shown, and none is to begin with. */
    few?: boolean;
    /** Which of a list of things, and neither their order nor their names. */
    plain?: boolean;
    /** Its choices are the service's to say, once it answers. */
    ask?: boolean;
    /** The views it is about; none is all of them. */
    views?: string[];
}

/** The key of the field that says which of its views a service with several shows. */
export const FIELD_VIEW = 'view';

/** What is made of a list of things: what is new is shown, so only the hidden ones are kept; where a few are chosen, they are the ones in `order`. */
export interface Picked { hidden?: string[]; names?: Record<string, string>; order?: string[] }

export interface Option { key: string; label: string; group: string; default: boolean; views?: string[] }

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
    /** Done to the thing of a row, from the row itself. */
    row?: boolean;
    option?: string;
    confirm?: Confirm;
    busy?: string;
    done?: string;
}

export interface Schema {
    id: string;
    name: string;
    icon: string;
    /** Where it is, and what it says of itself, in the list of widgets to add. */
    category?: string;
    about?: string;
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
    /** What it says, when that is a word and not a number. */
    text?: string;
    unit?: string;
    kind?: Kind;
    /** The whole it is counted from ("12/14"). */
    of?: number;
    decimals?: number;
    tone?: string;
    arrow?: 'down' | 'up' | string;
    share?: number | null;
    /** Only on a full tile: a smaller one shows the figures without it. */
    full?: boolean;
    /** Only on a tile of one row, where the rows it repeats have no room. */
    mini?: boolean;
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
/** What a value is, to be written in the reader's language: a moment in Unix ms, seconds, bytes, a share of 100, times over. */
export type Kind = 'since' | 'until' | 'span' | 'minutes' | 'bytes' | 'percent' | 'times' | 'moment' | 'day' | 'date';
export interface ListItem { label: string; value: number }
export interface List { key: string; title: string; tone?: string; items: ListItem[];
    /** What its values are, when they are not plain numbers. */
    kind?: Kind;
    /** What a whole bar is, when it is not the highest of the list. */
    max?: number;
}
/** One thing said of a row: a text, a value, or a text with the value in its {time}. */
export interface RowValue { title: string; text?: string; value?: number; kind?: Kind; bad?: boolean;
    /** The whole the value is a part of. */
    of?: number;
    /** What the value is on its way to. */
    to?: number;
    unit?: string;
    decimals?: number;
}
export interface Row {
    /** A translation key, or the thing's own name. */
    label?: string;
    name?: string;
    /** What it belongs to: the rows that follow one another with the same are drawn under it, with the note at its side. */
    group?: string;
    group_note?: RowValue;
    before?: string;
    after?: string;
    /** Said after them: a translation key. */
    mark?: string;
    tone: 'ok' | 'warn' | 'bad' | 'off' | string;
    /** A small picture of it. */
    face?: string;
    /** How far along it is, 0 to 100. */
    progress?: number;
    values?: RowValue[];
    /** Said in place of the values. */
    note?: RowValue;
    act?: RowAct;
}
/** What a row offers to do to its thing: a switch, which its first value says in words, or a button. */
export interface RowAct { id: string; on: string; is?: boolean }
/** One thing shown by its picture; without one, by its title. */
export interface Poster { title: string; image?: string; caption?: string; at?: number; link?: string;
    /** Said under the caption in place of `at`, or alone without a caption. */
    says?: RowValue;
}
export interface TableRow { label: string; unit?: string; decimals?: number; values: (number | null)[] }
export interface Table { key: string; columns: string[]; kinds?: Kind[]; rows: TableRow[] }
export interface Runs { title: string; total: number; failed: number; marks: boolean[] }
export interface Fact { label: string; value: number; kind?: Kind }
export interface Status { tone: 'ok' | 'warn' | 'busy' | string; text: string; name?: string; until?: number; at?: number; facts?: Fact[] }

export interface View {
    kpis?: KPI[];
    charts?: Chart[];
    lists?: List[];
    table?: Table;
    runs?: Runs;
    /** Things one under another, each with how it stands. */
    rows?: Row[];
    /** Things shown by their picture, as many as fit. */
    posters?: Poster[];
    /** Its pictures are square, as photos are. */
    square?: boolean;
    /** Said in place of everything else: why there is nothing to show. */
    notice?: { title: string; text: string; name?: string };
    status: Status;
    note?: string;
    actions?: string[];
    toggles?: Record<string, boolean>;
    link?: string;
}

/** What the server answers for a reading, a test or an action. */
export interface ServiceReply { ok: boolean; error?: string; view?: View;
    /** What the service has to choose from, by field. */
    choices?: Record<string, Choice[]>;
}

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
