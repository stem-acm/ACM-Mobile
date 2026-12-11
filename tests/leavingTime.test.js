// Leaving time of a check-in: the rules of the kiosk stepper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MINUTES,
  allowedHours,
  allowedMinutes,
  coerceMinute,
  halfDayEnd,
  initialTime,
  isPast,
  leavingLimit,
  refreshTime,
  timeLabel,
  zoneHourMinute,
  zoneTimeOfDay,
} from '../src/js/leavingTime.js';

const t = (hour, minute) => ({ hour, minute });
const ZONE = 'Indian/Antananarivo'; // UTC+3, no daylight saving time

test('minutes go by 5', () => {
  assert.deepEqual([...MINUTES], [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
});

test('halfDayEnd: the end of the last slot of the half-day of the open slot', () => {
  const slots = [
    { start: '08:00', end: '10:00' },
    { start: '10:00', end: '12:00' },
    { start: '14:00', end: '17:00' },
  ];
  assert.equal(halfDayEnd(slots, slots[0]), '12:00');
  assert.equal(halfDayEnd(slots, slots[1]), '12:00');
  assert.equal(halfDayEnd(slots, slots[2]), '17:00');
  // A slot that starts at 12:00 is in the afternoon.
  assert.equal(halfDayEnd([{ start: '12:00', end: '13:00' }, { start: '15:00', end: '18:00' }], { start: '12:00', end: '13:00' }), '18:00');
  // The open slot counts even when the list lacks it.
  assert.equal(halfDayEnd([], { start: '08:00', end: '12:30' }), '12:30');
  assert.equal(halfDayEnd(undefined, { start: '08:00', end: '12:30' }), '12:30');
});

test('leavingLimit: { hour, minute } of the half-day end; null without a slot', () => {
  assert.deepEqual(leavingLimit({ start: '08:00', end: '12:00' }, [{ start: '08:00', end: '12:00', state: 'current' }, { start: '14:00', end: '17:30', state: 'later' }]), t(12, 0));
  assert.deepEqual(leavingLimit({ start: '14:00', end: '17:30' }, []), t(17, 30));
  assert.equal(leavingLimit(null, []), null);
});

test('isPast: now and before now are past', () => {
  assert.equal(isPast(t(10, 30), t(10, 30)), true);
  assert.equal(isPast(t(10, 25), t(10, 30)), true);
  assert.equal(isPast(t(10, 35), t(10, 30)), false);
});

test('allowedHours: from the current hour to the hour of the limit', () => {
  assert.deepEqual(allowedHours(t(9, 12), t(12, 0)), [9, 10, 11, 12]);
  assert.deepEqual(allowedHours(t(11, 59), t(12, 0)), [12]);
  // From hh:55 no minute of the current hour is after now.
  assert.deepEqual(allowedHours(t(9, 55), t(12, 0)), [10, 11, 12]);
  assert.deepEqual(allowedHours(t(9, 54), t(12, 0)), [9, 10, 11, 12]);
  // Without a slot: to 23.
  assert.deepEqual(allowedHours(t(21, 10), null), [21, 22, 23]);
  // After the limit (the slot ended while the screen was open): the current hour only.
  assert.deepEqual(allowedHours(t(12, 20), t(12, 0)), [12]);
  assert.deepEqual(allowedHours(t(12, 57), t(12, 0)), [12]);
});

test('allowedMinutes: after now, and not after the limit in its hour', () => {
  assert.deepEqual(allowedMinutes(9, t(9, 12), t(12, 0)), [15, 20, 25, 30, 35, 40, 45, 50, 55]);
  assert.deepEqual(allowedMinutes(10, t(9, 12), t(12, 0)), [...MINUTES]);
  assert.deepEqual(allowedMinutes(12, t(9, 12), t(12, 0)), [0]);
  assert.deepEqual(allowedMinutes(17, t(15, 0), t(17, 30)), [0, 5, 10, 15, 20, 25, 30]);
  // A minute equal to now is not allowed.
  assert.deepEqual(allowedMinutes(9, t(9, 50), t(12, 0)), [55]);
  assert.deepEqual(allowedMinutes(9, t(9, 55), t(12, 0)), []);
  assert.deepEqual(allowedMinutes(23, t(23, 40), null), [45, 50, 55]);
});

test('coerceMinute: the nearest allowed minute of the hour', () => {
  assert.deepEqual(coerceMinute(t(10, 30), t(9, 12), t(12, 0)), t(10, 30));
  assert.deepEqual(coerceMinute(t(12, 30), t(9, 12), t(12, 0)), t(12, 0)); // after the limit
  assert.deepEqual(coerceMinute(t(9, 0), t(9, 12), t(12, 0)), t(9, 15)); // before now
  assert.deepEqual(coerceMinute(t(17, 45), t(15, 0), t(17, 30)), t(17, 30));
  // No minute left in the hour: the minute of the limit (0 without a limit).
  assert.deepEqual(coerceMinute(t(9, 20), t(9, 57), t(12, 30)), t(9, 30));
  assert.deepEqual(coerceMinute(t(23, 20), t(23, 57), null), t(23, 0));
});

test('initialTime: the limit with an open slot', () => {
  assert.deepEqual(initialTime(t(9, 12), t(12, 0)), t(12, 0));
  assert.deepEqual(initialTime(t(15, 40), t(17, 30)), t(17, 30));
});

test('initialTime without a slot: 5 minutes from now, rounded up to 5 minutes, at most 23:55', () => {
  assert.deepEqual(initialTime(t(9, 12), null), t(9, 20));
  assert.deepEqual(initialTime(t(9, 10), null), t(9, 15));
  assert.deepEqual(initialTime(t(9, 56), null), t(10, 5));
  assert.deepEqual(initialTime(t(23, 53), null), t(23, 55));
});

test('refreshTime: a time still after now is kept; a past one is replaced by the proposal', () => {
  assert.deepEqual(refreshTime(t(10, 30), t(10, 5), t(12, 0)), t(10, 30));
  assert.deepEqual(refreshTime(t(10, 30), t(10, 30), t(12, 0)), t(12, 0));
  assert.deepEqual(refreshTime(t(10, 30), t(11, 2), t(12, 0)), t(12, 0));
  assert.deepEqual(refreshTime(t(21, 0), t(21, 3), null), t(21, 10));
});

test('zoneHourMinute: the time zone of the app, not the zone of the phone', () => {
  assert.deepEqual(zoneHourMinute(new Date('2026-11-20T07:30:00.000Z'), ZONE), t(10, 30));
  assert.deepEqual(zoneHourMinute(new Date('2026-11-20T21:05:00.000Z'), ZONE), t(0, 5));
  assert.deepEqual(zoneHourMinute(new Date('2026-11-20T07:30:00.000Z'), 'UTC'), t(7, 30));
});

test('zoneHourMinute without a zone, or with an unknown one: the phone clock', () => {
  const date = new Date(2026, 10, 20, 14, 45);
  assert.deepEqual(zoneHourMinute(date, null), t(14, 45));
  assert.deepEqual(zoneHourMinute(date, 'Not/AZone'), t(14, 45));
});

test('zoneTimeOfDay: the instant of HH:mm today in the time zone of the app', () => {
  const now = new Date('2026-11-20T07:30:00.000Z'); // Friday 10:30 in the zone
  assert.equal(zoneTimeOfDay(now, 12, 0, ZONE).toISOString(), '2026-11-20T09:00:00.000Z');
  assert.equal(zoneTimeOfDay(now, 17, 30, ZONE).toISOString(), '2026-11-20T14:30:00.000Z');
  // 00:30 in the zone is still the day before in UTC: the day is the one of the zone.
  const night = new Date('2026-11-20T21:30:00.000Z'); // Saturday 00:30 in the zone
  assert.equal(zoneTimeOfDay(night, 8, 0, ZONE).toISOString(), '2026-11-21T05:00:00.000Z');
});

test('zoneTimeOfDay: a zone with daylight saving time', () => {
  // 2026-03-29 is the day of the change in Paris (UTC+1 → UTC+2 at 02:00).
  const now = new Date('2026-03-29T08:00:00.000Z');
  assert.equal(zoneTimeOfDay(now, 12, 0, 'Europe/Paris').toISOString(), '2026-03-29T10:00:00.000Z');
  assert.equal(zoneTimeOfDay(new Date('2026-01-15T08:00:00.000Z'), 12, 0, 'Europe/Paris').toISOString(), '2026-01-15T11:00:00.000Z');
});

test('zoneTimeOfDay without a zone: the phone clock', () => {
  const date = zoneTimeOfDay(new Date(2026, 10, 20, 9, 12, 33), 12, 5, null);
  assert.deepEqual([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()], [2026, 10, 20, 12, 5, 0]);
});

test('timeLabel: HH:mm', () => {
  assert.equal(timeLabel(t(9, 5)), '09:05');
  assert.equal(timeLabel(t(17, 30)), '17:30');
});
