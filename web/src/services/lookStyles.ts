import { readLook, writeLook, type Look } from './widgetLook';

/**
 * The styles an account saved to give its tiles: a name and a look. The server keeps the list whole, as it was
 * sent; what a look may say is decided here, by the same reader the board's tiles go through.
 */
export type StyleKind = 'widget' | 'bookmark' | 'section';

export interface SavedStyle {
    name: string;
    /** The tiles it is for. One saved before styles had a kind has none. */
    kind?: StyleKind;
    look: Look;
}

export const styleIsFor = (style: SavedStyle, kind: StyleKind): boolean => !style.kind || style.kind === kind;

const KINDS: readonly unknown[] = ['widget', 'bookmark', 'section'];

/** The server's own limits. */
export const STYLES_MAX = 50;
export const STYLE_NAME_MAX = 40;

interface Stored { name: string; kind?: StyleKind; content: Record<string, unknown> }

export const storedStyle = ({ name, kind, look }: SavedStyle): Stored => {
    const content: Record<string, unknown> = {};
    writeLook(content, look);
    return { name, ...(kind && { kind }), content };
};

export const readStyles = (value: unknown): SavedStyle[] => (Array.isArray(value) ? value : [])
    .filter((s): s is Stored => !!s && typeof s.name === 'string' && !!s.content && typeof s.content === 'object')
    .slice(0, STYLES_MAX)
    .map(s => ({
        name: s.name.slice(0, STYLE_NAME_MAX), ...(KINDS.includes(s.kind) && { kind: s.kind }), look: readLook(s.content),
    }));

/** The service is taken in when it is used, so the pure parts above load without a browser. */
const api = async () => (await import('./apiService')).apiService;

/** Throws when they cannot be read: an empty list saved over the real one would lose it. */
export async function fetchStyles(): Promise<SavedStyle[]> {
    const r = await (await api()).get<{ styles?: unknown }>('/api/look-styles');
    return readStyles(r?.styles);
}

export async function saveStyles(styles: SavedStyle[]): Promise<void> {
    await (await api()).put('/api/look-styles', { styles: styles.map(storedStyle) });
}
