/**
 * Text as a search compares it: lower-cased and without the accents that sit on a
 * letter, so "cafe" finds "Café" and the other way round. Only combining
 * diacritical marks (U+0300–U+036F) are dropped; the marks that make a letter of
 * other scripts (Indic vowel signs, Thai tones, Hangul) are kept, and the result is
 * composed again so those scripts compare as they are written. What is shown is
 * never folded: this is for comparing.
 */
export function foldText(s: string): string {
    return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();
}
