/**
 * Reports which keys a catalogue is missing, which it has that English does
 * not, and which are empty. Exits with an error when any catalogue differs.
 *
 * It reports and writes nothing. A missing key filled with the English sentence
 * is a catalogue that looks complete and reads as neglected, so every language
 * is translated by hand and this is the tool that says what still needs it.
 */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const LOCALE_DIR = join(process.cwd(), 'web/public/locales');

function read(file: string): Record<string, string> {
    return JSON.parse(readFileSync(join(LOCALE_DIR, file), 'utf-8'));
}

const masterKeys = Object.keys(read('en.json'));
const inMaster = new Set(masterKeys);
let differing = 0;

for (const file of readdirSync(LOCALE_DIR).sort()) {
    if (!file.endsWith('.json') || file === 'en.json') continue;

    const table = read(file);
    const keys = Object.keys(table);
    const report = {
        'missing': masterKeys.filter(k => !Object.hasOwn(table, k)),
        'not in en': keys.filter(k => !inMaster.has(k)),
        'empty': keys.filter(k => !table[k]?.trim()),
    };

    if (Object.values(report).every(list => list.length === 0)) continue;

    differing++;
    console.log(`\n${file.replace('.json', '')}`);
    for (const [label, list] of Object.entries(report)) {
        if (list.length) console.log(`  ${label} (${list.length}): ${list.join(', ')}`);
    }
}

if (differing === 0) {
    console.log(`all catalogues match en.json (${masterKeys.length} keys)`);
} else {
    console.log(`\n${differing} catalogue(s) differ from en.json`);
    process.exitCode = 1;
}
