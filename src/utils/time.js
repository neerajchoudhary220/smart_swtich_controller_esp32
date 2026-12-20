import { DateTime } from 'luxon';

export function nowUtcIso() {
  return new Date().toISOString();
}

export function isValidTimezone(tz) {
  if (typeof tz !== 'string' || !tz.trim()) {
    return false;
  }
  return DateTime.now().setZone(tz).isValid;
}

/**
 * Compute the next UTC ISO execution timestamp for a schedule.
 * Returns null if a one-time schedule is already in the past or no valid future slot exists.
 *
 * @param {object} schedule
 * @param {'once'|'daily'|'weekdays'} schedule.type
 * @param {string} schedule.timezone - IANA timezone, e.g. 'Asia/Kolkata'
 * @param {string|null} schedule.scheduled_date - 'YYYY-MM-DD' for 'once'
 * @param {string} schedule.scheduled_time - 'HH:mm' or 'HH:mm:ss'
 * @param {number[]|string|null} schedule.weekdays - ISO weekdays 1 (Mon) .. 7 (Sun)
 * @param {Date|string|number} [fromDate] - reference time (exclusive, strictly after)
 */
export function calculateNextRunAt(schedule, fromDate = new Date()) {
  const zone = isValidTimezone(schedule.timezone) ? schedule.timezone : 'Asia/Kolkata';
  const refUtc = fromDate instanceof Date
    ? DateTime.fromJSDate(fromDate, { zone: 'utc' })
    : typeof fromDate === 'number'
      ? DateTime.fromMillis(fromDate, { zone: 'utc' })
      : DateTime.fromISO(String(fromDate), { zone: 'utc' });

  const refLocal = refUtc.setZone(zone);

  const timeParts = String(schedule.scheduled_time || '').split(':').map(Number);
  const hour = timeParts[0] ?? 0;
  const minute = timeParts[1] ?? 0;
  const second = timeParts[2] ?? 0;

  if (schedule.type === 'once') {
    if (!schedule.scheduled_date) {
      return null;
    }
    const [year, month, day] = String(schedule.scheduled_date).split('-').map(Number);
    const candidate = DateTime.fromObject(
      { year, month, day, hour, minute, second, millisecond: 0 },
      { zone }
    );
    if (!candidate.isValid || candidate <= refLocal) {
      return null;
    }
    return candidate.toUTC().toISO();
  }

  if (schedule.type === 'daily') {
    let candidate = refLocal.set({ hour, minute, second, millisecond: 0 });
    if (candidate <= refLocal) {
      candidate = candidate.plus({ days: 1 });
    }
    return candidate.toUTC().toISO();
  }

  if (schedule.type === 'weekdays') {
    let days = schedule.weekdays;
    if (typeof days === 'string') {
      try {
        days = JSON.parse(days);
      } catch {
        days = [];
      }
    }
    const validDays = new Set(
      Array.isArray(days) ? days.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7) : []
    );
    if (validDays.size === 0) {
      return null;
    }

    for (let offset = 0; offset <= 7; offset += 1) {
      const candidate = refLocal
        .plus({ days: offset })
        .set({ hour, minute, second, millisecond: 0 });
      if (validDays.has(candidate.weekday) && candidate > refLocal) {
        return candidate.toUTC().toISO();
      }
    }
    return null;
  }

  return null;
}

