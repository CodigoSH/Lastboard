import { describe, expect, test } from 'bun:test';
import { spanUnit } from '../widgets/service/serviceView.template';

describe('a span said in one short unit', () => {
    test('each unit up to the next', () => {
        expect(spanUnit(34)).toEqual([34, 'second']);
        expect(spanUnit(42 * 60)).toEqual([42, 'minute']);
        expect(spanUnit(8 * 3600)).toEqual([8, 'hour']);
        expect(spanUnit(3 * 86400)).toEqual([3, 'day']);
    });
    test('rounding up carries into the next unit: never "60 min" or "24 h"', () => {
        expect(spanUnit(3599)).toEqual([1, 'hour']);
        expect(spanUnit(59.7 * 60)).toEqual([1, 'hour']);
        expect(spanUnit(23.6 * 3600)).toEqual([1, 'day']);
        expect(spanUnit(-5)).toEqual([0, 'second']);
    });
});
