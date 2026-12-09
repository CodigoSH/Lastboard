/**
 * When the sun rises and sets on a day at a place, worked out here so a clock needs no network for it. The
 * sunrise equation, good to a couple of minutes away from the poles.
 */

const RAD = Math.PI / 180;
const DAY_MS = 86400_000;
/** The sun's centre when its upper edge touches the horizon, seen through the air. */
const HORIZON = -0.833;
/** Noon UTC on 1 January 2000, which the equation counts days from. */
const EPOCH = Date.UTC(2000, 0, 1, 12);

/**
 * `year`, `month` (1-12) and `day` are the place's own date. Null where the sun does not cross the horizon that
 * day: the polar day and the polar night.
 */
export function sunTimes(year: number, month: number, day: number, latitude: number, longitude: number): { rise: number; set: number } | null {
    const days = Math.round((Date.UTC(year, month - 1, day, 12) - EPOCH) / DAY_MS);
    const noon = days - longitude / 360;
    const anomaly = (357.5291 + 0.98560028 * noon) % 360;
    const centre = 1.9148 * Math.sin(anomaly * RAD) + 0.02 * Math.sin(2 * anomaly * RAD) + 0.0003 * Math.sin(3 * anomaly * RAD);
    const ecliptic = (anomaly + centre + 180 + 102.9372) % 360;
    const transit = noon + 0.0053 * Math.sin(anomaly * RAD) - 0.0069 * Math.sin(2 * ecliptic * RAD);
    const declination = Math.asin(Math.sin(ecliptic * RAD) * Math.sin(23.4397 * RAD));
    const cos = (Math.sin(HORIZON * RAD) - Math.sin(latitude * RAD) * Math.sin(declination)) / (Math.cos(latitude * RAD) * Math.cos(declination));
    if (!(Math.abs(cos) <= 1)) return null;
    const half = Math.acos(cos) / RAD / 360;
    return { rise: EPOCH + (transit - half) * DAY_MS, set: EPOCH + (transit + half) * DAY_MS };
}
