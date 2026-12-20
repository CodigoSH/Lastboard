import { describe, expect, it } from 'bun:test';
import { foldText } from './foldText';

describe('foldText', () => {
    it('matches with and without accents, in either direction', () => {
        expect(foldText('Café local')).toBe('cafe local');
        expect(foldText('cafe')).toBe('cafe');
        expect(foldText('Café local').includes(foldText('CAFÉ'))).toBe(true);
        expect(foldText('Café local').includes(foldText('cafe'))).toBe(true);
        expect(foldText('Cafe local').includes(foldText('café'))).toBe(true);
    });

    it('treats a letter written as base plus mark like the precomposed one', () => {
        expect(foldText('e\u0301')).toBe(foldText('é'));
    });

    it('folds the accents of other European alphabets', () => {
        expect(foldText('Ñandú')).toBe('nandu');
        expect(foldText('Ελλάδα')).toBe('ελλαδα');
        expect(foldText('Йога')).toBe('иога');
    });

    it('keeps what makes a letter in scripts where the marks are not accents', () => {
        expect(foldText('कि')).toBe('कि');
        expect(foldText('한글')).toBe('한글');
        expect(foldText('ไก่')).toBe('ไก่');
    });
});
