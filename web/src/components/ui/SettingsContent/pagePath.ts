/**
 * Where a page of the settings is: its section, and inside it the path of the page that is open ("users" and
 * "new/perms"). Written together, "users/new/perms", it is what a row leads to.
 */
export function splitPath(path: string): { section: string; page: string } {
    const at = path.indexOf('/');
    return at < 0 ? { section: path, page: '' } : { section: path.slice(0, at), page: path.slice(at + 1) };
}

/** The page a page hangs from; '' is the main page of the section. */
export const parentPage = (page: string): string => page.slice(0, Math.max(0, page.lastIndexOf('/')));
