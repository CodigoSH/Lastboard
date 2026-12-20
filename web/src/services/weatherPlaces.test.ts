import { beforeEach, describe, expect, test } from 'bun:test';
import { choosePlace, chosenPlace, MAX_PLACES, onPlaceChosen, pillName, storePlaces, weatherPlaces } from './weatherPlaces';

const madrid = { city: 'Madrid', latitude: 40.4168, longitude: -3.7038 };
const london = { city: 'London', latitude: 51.5072, longitude: -0.1276 };

describe('weatherPlaces', () => {
    test('a widget saved with one place has that place', () => {
        expect(weatherPlaces({ widgetId: 'weather', ...madrid })).toEqual([madrid]);
    });

    test('the first place is the widget\'s own and the others follow it', () => {
        expect(weatherPlaces({ ...madrid, places: [london] })).toEqual([madrid, london]);
    });

    test('a place without coordinates is not a place', () => {
        expect(weatherPlaces({ city: 'Nowhere', latitude: 0, longitude: 0 })).toEqual([]);
        expect(weatherPlaces({ ...madrid, places: [{ city: 'X' }, null, 'x', { city: 'Y', latitude: 'a', longitude: 1 }] })).toEqual([madrid]);
        expect(weatherPlaces(null)).toEqual([]);
        expect(weatherPlaces({ ...madrid, places: 'no' })).toEqual([madrid]);
    });

    test('a place that never had a name is named by where it is', () => {
        expect(weatherPlaces({ city: '', latitude: 1.234, longitude: -5.678 })[0].city).toBe('1.23, -5.68');
    });

    test('no more than the limit', () => {
        const many = Array.from({ length: 10 }, (_, i) => ({ city: `C${i}`, latitude: i + 1, longitude: 1 }));
        expect(weatherPlaces({ ...madrid, places: many })).toHaveLength(MAX_PLACES);
    });
});

describe('storePlaces', () => {
    test('the first place is written as the widget\'s own, the rest as places', () => {
        const c: Record<string, any> = {};
        storePlaces(c, [madrid, london]);
        expect(c).toEqual({ ...madrid, places: [london] });
        expect(weatherPlaces(c)).toEqual([madrid, london]);
    });

    test('one place leaves the widget as it was before there were several', () => {
        const c: Record<string, any> = { ...madrid, places: [london] };
        storePlaces(c, [madrid]);
        expect(c).toEqual(madrid);
        expect('places' in c).toBe(false);
    });

    test('none leaves it without a place', () => {
        const c: Record<string, any> = { ...madrid, places: [london] };
        storePlaces(c, []);
        expect(c).toEqual({ city: '', latitude: 0, longitude: 0 });
    });
});

describe('pillName', () => {
    const both = [madrid, london];
    test('a tile named after a place, or not named, wears the place on show', () => {
        expect(pillName('Madrid', both, 1)).toBe('London');
        expect(pillName('', both, 0)).toBe('Madrid');
    });
    test('a name of its own stays and says the place', () => {
        expect(pillName('Home', both, 1)).toBe('Home · London');
    });
});

describe('the place on show', () => {
    beforeEach(() => { choosePlace(7, 0); });

    test('the first until another is chosen', () => {
        expect(chosenPlace(7, 3)).toBe(0);
    });

    test('a choice is kept for that widget only', () => {
        choosePlace(7, 2);
        expect(chosenPlace(7, 3)).toBe(2);
        expect(chosenPlace(8, 3)).toBe(0);
    });

    test('a choice that no longer exists is the first', () => {
        choosePlace(7, 2);
        expect(chosenPlace(7, 2)).toBe(0);
    });

    test('a choice tells those who listen, until they stop', () => {
        const heard: number[] = [];
        const off = onPlaceChosen(id => heard.push(id));
        choosePlace(7, 1);
        off();
        choosePlace(7, 0);
        expect(heard).toEqual([7]);
    });
});
