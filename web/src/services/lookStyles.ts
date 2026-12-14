import { readLook, writeLook, type Look } from './widgetLook';

/**
 * The styles an account saved to give its tiles: a name and a look. The server keeps the list whole, as it was
 * sent; what a look may say is decided here, by the same reader the board's tiles go through.
 */
export interface SavedStyle {
    name: string;
    look: Look;
}

/** The server's own limits. */
export const STYLES_MAX = 50;
export const STYLE_NAME_MAX = 40;

interface Stored { name: string; content: Record<string, unknown> }

export const storedStyle = ({ name, look }: SavedStyle): Stored => {
    const content: Record<string, unknown> = {};
    writeLook(content, look);
    return { name, content };
};

export const readStyles = (value: unknown): SavedStyle[] => (Array.isArray(value) ? value : [])
    .filter((s): s is Stored => !!s && typeof s.name === 'string' && !!s.content && typeof s.content === 'object')
    .slice(0, STYLES_MAX)
    .map(s => ({ name: s.name.slice(0, STYLE_NAME_MAX), look: readLook(s.content) }));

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
