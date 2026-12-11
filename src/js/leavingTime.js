// Leaving time of a check-in (step 2 of 2). Pure.
//
// The rules are those of the kiosk stepper (ACM-Frontend
// src/app/components/stepper/stepper.component.ts and utils/checkin-schedule.util.ts):
//   - the time is today, in the time zone of the app, never in the zone of the phone;
//   - minutes go by 5; a time that is now or before now is not allowed;
//   - with an open slot the limit is the end of the last slot of the half-day of that slot
//     (morning: slots that start before 12:00; afternoon: the others), and the first proposal
//     is that limit; without a slot the limit is 23:55 and the proposal is 5 minutes from now,
//     rounded up to the next 5 minutes.
// A time is `{ hour, minute }`.

export const MINUTES = Object.freeze([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);

/** Slots that start at or after this time are in the afternoon. */
const AFTERNOON_START = '12:00';

/** `7` → `07`. */
export function pad2(value) {
  return String(value).padStart(2, '0');
}

/** `{ hour: 9, minute: 5 }` → `09:05`. */
export function timeLabel(time) {
  return `${pad2(time.hour)}:${pad2(time.minute)}`;
}

const formats = new Map();

function zoneFormat(timeZone) {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formats.set(timeZone, format);
  }
  return format;
}

/** The wall-clock date and time of an instant in a time zone. */
function zoneParts(date, timeZone) {
  const parts = zoneFormat(timeZone).formatToParts(date);
  const part = (type) => Number(parts.find((item) => item.type === type)?.value ?? '');
  return {
    year: part('year'),
    month: part('month'),
    day: part('day'),
    hour: part('hour'),
    minute: part('minute'),
    second: part('second'),
  };
}

/** The offset of a time zone from UTC at an instant, in milliseconds (UTC+3 gives 3 h). */
function zoneOffset(time, timeZone) {
  const p = zoneParts(new Date(time), timeZone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(time / 1000) * 1000;
}

/**
 * The hour and the minute of an instant in a time zone. Without a zone (or with a zone name
 * that the WebView does not know) the clock of the phone is used, as the kiosk does.
 */
export function zoneHourMinute(date, timeZone) {
  if (timeZone) {
    try {
      const { hour, minute } = zoneParts(date, timeZone);
      return { hour, minute };
    } catch {
      /* unknown zone: the phone clock */
    }
  }
  return { hour: date.getHours(), minute: date.getMinutes() };
}

/** The instant of `hour:minute` on the day of `date`, in a time zone (phone zone without one). */
export function zoneTimeOfDay(date, hour, minute, timeZone) {
  if (timeZone) {
    try {
      const p = zoneParts(date, timeZone);
      const wall = Date.UTC(p.year, p.month - 1, p.day, hour, minute);
      // The offset can change on that day (daylight saving time): take it at the first guess.
      const guess = wall - zoneOffset(wall, timeZone);
      return new Date(wall - zoneOffset(guess, timeZone));
    } catch {
      /* unknown zone: the phone clock */
    }
  }
  const local = new Date(date);
  local.setHours(hour, minute, 0, 0);
  return local;
}

/**
 * The end of the last slot of the half-day of `slot`, as `HH:mm`. `slot` counts even when
 * `slots` lacks it.
 * @param {{ start: string, end: string }[]} slots  the slots of today
 * @param {{ start: string, end: string }} slot  the open slot
 */
export function halfDayEnd(slots, slot) {
  const afternoon = slot.start >= AFTERNOON_START;
  // `HH:mm` texts compare in the same order as the times.
  return (Array.isArray(slots) ? slots : [])
    .filter((item) => item.start >= AFTERNOON_START === afternoon)
    .reduce((end, item) => (item.end > end ? item.end : end), slot.end);
}

/** The limit of the leaving time as `{ hour, minute }`, or null without an open slot. */
export function leavingLimit(slot, slots) {
  if (!slot) return null;
  const [hour, minute] = halfDayEnd(slots, slot).split(':').map(Number);
  return { hour, minute };
}

/** True when the time is now or before now. */
export function isPast(time, now) {
  return time.hour * 60 + time.minute <= now.hour * 60 + now.minute;
}

/** The hours of the hour list: from now to the limit (23 without a limit). */
export function allowedHours(now, end) {
  const lastHour = Math.max(end ? end.hour : 23, now.hour);
  // From hh:55, no minute of the current hour is after now.
  const firstHour = Math.min(now.minute >= 55 ? now.hour + 1 : now.hour, lastHour);
  return Array.from({ length: lastHour - firstHour + 1 }, (_, index) => firstHour + index);
}

/** The minutes of the minute list for an hour: none before now, none after the limit. */
export function allowedMinutes(hour, now, end) {
  return MINUTES.filter(
    (minute) => !isPast({ hour, minute }, now) && (!end || hour !== end.hour || minute <= end.minute)
  );
}

/** The time with its minute replaced by the nearest allowed minute of its hour. */
export function coerceMinute(time, now, end) {
  const available = allowedMinutes(time.hour, now, end);
  if (available.includes(time.minute)) return { ...time };
  if (available.length === 0) return { hour: time.hour, minute: end ? end.minute : 0 };
  return {
    hour: time.hour,
    minute: time.minute < available[0] ? available[0] : available[available.length - 1],
  };
}

/** The first proposal: the limit with an open slot, else 5 minutes from now (at most 23:55). */
export function initialTime(now, end) {
  const proposal = end
    ? end.hour * 60 + end.minute
    : Math.min(Math.ceil((now.hour * 60 + now.minute + 5) / 5) * 5, 23 * 60 + 55);
  return coerceMinute({ hour: Math.floor(proposal / 60), minute: proposal % 60 }, now, end);
}

/**
 * The chosen time read again at a later `now`: a time that is still after now is kept (its
 * minute is made valid); a time that is not after now is replaced by the first proposal.
 */
export function refreshTime(time, now, end) {
  return isPast(time, now) ? initialTime(now, end) : coerceMinute(time, now, end);
}
