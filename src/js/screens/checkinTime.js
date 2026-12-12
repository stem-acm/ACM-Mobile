// Check-in of another member, step 2 of 2 "Leaving time".
//
// Header: back arrow (→ step 1 with the selection kept, as the Android back button),
// "Check in", "2 of 2". The member with the chosen activity, then the time as two boxes, hour
// and minute; a tap on a box opens the list of the allowed values of that part. The values,
// the limit and the first proposal are those of the kiosk (leavingTime.js), in the time zone
// of the app and on the clock of the server. "Check in <first name>" sends
// POST /api/checkins; the screen that follows is the one of checkin.js. FLAG_SECURE is on
// while the screen is shown.
//
// Params: `result` and `badge` (as step 1), `activity` ({ id, name }) and `pages` (given back
// to step 1).

import { go } from '../nav.js';
import { api } from '../api.js';
import { sessionMemberId } from '../auth.js';
import { disablePrivacyScreen, enablePrivacyScreen } from '../native.js';
import * as photos from '../photos.js';
import * as schedule from '../schedule.js';
import { memberName } from '../format.js';
import { submitCheckin } from '../checkin.js';
import {
  allowedHours,
  allowedMinutes,
  coerceMinute,
  initialTime,
  leavingLimit,
  pad2,
  refreshTime,
  timeLabel,
  zoneHourMinute,
  zoneTimeOfDay,
} from '../leavingTime.js';
import { renderTemplate } from './dom.js';

export const TEXTS = Object.freeze({
  slotEnds: (time) => `Slot ends at ${time}`,
  checkIn: (firstName) => `Check in ${firstName}`,
  checkingIn: 'Checking in…',
});

/** Label of the button: "Check in <first name>" (the name of the card without a first name). */
export function submitLabel(member) {
  const first = member && typeof member.firstName === 'string' ? member.firstName.trim() : '';
  return TEXTS.checkIn(first || memberName(member));
}

let view = null;

export function mount(root, params = {}) {
  const refs = renderTemplate(root, 'checkinTime');
  const result = params.result || {};
  const cached = schedule.cached();
  view = {
    refs,
    params,
    timeZone: typeof result.timezone === 'string' ? result.timezone : cached ? cached.timezone : null,
    end: leavingLimit(result.slot, result.todaySlots),
    time: null,
    open: null, // 'hour' | 'minute': the list that is shown
    sending: false,
    controller: new AbortController(),
  };
  view.time = initialTime(nowInZone(), view.end);
  enablePrivacyScreen().catch((error) => console.warn('checkin: privacy screen failed', error));

  const member = result.member || null;
  refs.name.textContent = memberName(member);
  refs.activity.textContent = params.activity ? params.activity.name : '';
  refs.photo.addEventListener('error', () => {
    if (!refs.photo.src.endsWith(photos.DEFAULT_AVATAR)) refs.photo.src = photos.DEFAULT_AVATAR;
  });
  const current = view;
  photos.load(member && member.photoUrl).then((url) => {
    if (view === current && url !== photos.DEFAULT_AVATAR) refs.photo.src = url;
  });

  refs.limit.hidden = !view.end;
  refs.limit.textContent = view.end ? TEXTS.slotEnds(timeLabel(view.end)) : '';
  refs.submit.textContent = submitLabel(member);

  refs.back.addEventListener('click', () => go('checkinActivity', backParams()));
  refs.hour.addEventListener('click', () => toggle('hour'));
  refs.minute.addEventListener('click', () => toggle('minute'));
  refs.submit.addEventListener('click', onSubmit);

  render();
}

export function unmount() {
  if (!view) return;
  view.controller.abort();
  view = null;
  disablePrivacyScreen().catch((error) => console.warn('checkin: privacy screen failed', error));
}

/** Android back button: step 1 with the selection and the loaded activities. */
export function backParams() {
  if (!view) return {};
  const { result, badge, activity, pages } = view.params;
  return { result, badge, activity, pages };
}

/** The hour and the minute of the server clock in the time zone of the app. */
function nowInZone() {
  return zoneHourMinute(schedule.now(), view.timeZone);
}

// ---------------------------------------------------------------- Time

function toggle(part) {
  if (!view || view.sending) return;
  view.open = view.open === part ? null : part;
  // As the kiosk: the hour list is read on the current time.
  if (view.open === 'hour') view.time = refreshTime(view.time, nowInZone(), view.end);
  render();
}

function choose(part, value) {
  if (!view) return;
  view.time = coerceMinute({ ...view.time, [part]: value }, nowInZone(), view.end);
  view.open = null;
  render();
}

function render() {
  if (!view) return;
  const { refs, time, open, end } = view;
  refs.hour.textContent = pad2(time.hour);
  refs.minute.textContent = pad2(time.minute);
  refs.hour.setAttribute('aria-expanded', String(open === 'hour'));
  refs.minute.setAttribute('aria-expanded', String(open === 'minute'));
  refs.hour.classList.toggle('open', open === 'hour');
  refs.minute.classList.toggle('open', open === 'minute');

  refs.options.hidden = !open;
  refs.options.replaceChildren();
  if (!open) return;
  const now = nowInZone();
  const values = open === 'hour' ? allowedHours(now, end) : allowedMinutes(time.hour, now, end);
  for (const value of values) {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'time-option';
    option.setAttribute('role', 'option');
    const on = time[open] === value;
    option.classList.toggle('selected', on);
    option.setAttribute('aria-selected', String(on));
    option.textContent = pad2(value);
    option.addEventListener('click', () => choose(open, value));
    refs.options.append(option);
  }
}

// ---------------------------------------------------------------- Check-in

async function onSubmit() {
  const v = view;
  if (!v || v.sending) return;
  const { result, badge, activity } = v.params;
  if (!badge || !activity) return;
  // As the kiosk: the time is read again; a leaving time that is not after now is replaced.
  v.time = refreshTime(v.time, nowInZone(), v.end);
  v.open = null;
  v.sending = true;
  render();
  const { submit } = v.refs;
  submit.disabled = true;
  const spinner = document.createElement('span');
  spinner.className = 'spinner spinner-light';
  submit.replaceChildren(spinner, document.createTextNode(` ${TEXTS.checkingIn}`));

  const checkOutTime = zoneTimeOfDay(schedule.now(), v.time.hour, v.time.minute, v.timeZone).toISOString();
  const target = await submitCheckin(
    api.request,
    { result, badge, activity, checkOutTime },
    sessionMemberId(),
    { signal: v.controller.signal }
  );
  if (view !== v) return; // left during the request, or the 401/403 rule navigated
  if (target) {
    await go(target.screen, target.params);
    return;
  }
  v.sending = false;
  submit.disabled = false;
  submit.textContent = submitLabel(result && result.member);
}
