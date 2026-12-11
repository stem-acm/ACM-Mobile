// Check-in of another member, step 1 of 2 "Purpose of visit".
//
// Header: back arrow (→ scanner in check-in mode, as the Android back button), "Check in",
// "1 of 2". The member of the verified badge, then the activities of the check-in page, one
// card per activity; one is selected at a time, none at arrival. The pages of
// GET /api/activities?today=true&isActive=true&limit=10&offset=… load one after the other when the bottom of
// the list is reached (activityPages.js). "Next" stays at the bottom, outside the scrolling
// list, disabled until an activity is selected → step 2. FLAG_SECURE is on while the screen is
// shown, as on the result screen.
//
// Params: `result` and `badge` (the NOT_CHECKED_IN answer of the verification and the scanned
// badge); `notice` (message of the server after a refused check-in); `activity` and `pages`
// (the selection and the loaded pages, when step 2 returns here).

import { go } from '../nav.js';
import { api } from '../api.js';
import { disablePrivacyScreen, enablePrivacyScreen } from '../native.js';
import * as photos from '../photos.js';
import { memberName } from '../format.js';
import { ACTIVITIES_PATH, activityEmoji, createActivityPages, pageQuery, pagesView } from '../activityPages.js';
import { CHECKIN_MODE } from '../checkin.js';
import { renderTemplate } from './dom.js';

const NEAR_BOTTOM_PX = 200;

export const TEXTS = Object.freeze({
  member: (n) => `Member #${n}`,
  loadingMore: 'Loading more…',
  loadFailed: 'Cannot load the activities',
  empty: 'No activity today',
});

let view = null;

export function mount(root, params = {}) {
  const refs = renderTemplate(root, 'checkinActivity');
  const result = params.result || {};
  view = {
    refs,
    params,
    pages: params.pages || createActivityPages(),
    selected: params.activity || null, // { id, name }
    buttons: new Map(), // activity id → element
    controller: new AbortController(),
  };
  enablePrivacyScreen().catch((error) => console.warn('checkin: privacy screen failed', error));

  const member = result.member || null;
  refs.name.textContent = memberName(member);
  refs.number.textContent = member ? TEXTS.member(member.registrationNumber) : '';
  refs.photo.addEventListener('error', () => {
    if (!refs.photo.src.endsWith(photos.DEFAULT_AVATAR)) refs.photo.src = photos.DEFAULT_AVATAR;
  });
  const current = view;
  photos.load(member && member.photoUrl).then((url) => {
    if (view === current && url !== photos.DEFAULT_AVATAR) refs.photo.src = url;
  });

  refs.notice.hidden = !params.notice;
  refs.noticeText.textContent = params.notice || '';

  refs.back.addEventListener('click', () => go('scanner', backParams()));
  refs.next.addEventListener('click', onNext);
  refs.stateRetry.addEventListener('click', retry);
  refs.footerRetry.addEventListener('click', retry);
  refs.scroll.addEventListener('scroll', onScroll, { passive: true });

  render();
  if (view.pages.state.loaded) fillScreen();
  else loadNext();
}

export function unmount() {
  if (!view) return;
  view.controller.abort();
  // A request cut by the abort must not leave the pages "loading" when step 2 returns here.
  view.pages.cancel();
  view = null;
  disablePrivacyScreen().catch((error) => console.warn('checkin: privacy screen failed', error));
}

/** Android back button: the scanner in check-in mode. */
export function backParams() {
  return { mode: CHECKIN_MODE };
}

// ---------------------------------------------------------------- Data

function isAuthOrAbort(error) {
  const kind = error && error.kind;
  return kind === 'unauthorized' || kind === 'forbidden' || kind === 'aborted';
}

/** Loads the next page, when there is one and no request runs. */
async function loadNext() {
  const v = view;
  if (!v || !v.pages.canLoad()) return;
  v.pages.start();
  render();
  try {
    const { data, pagination } = await api.request('GET', ACTIVITIES_PATH, {
      query: pageQuery(v.pages.state.nextOffset),
      signal: v.controller.signal,
    });
    if (view !== v) return;
    v.pages.addPage(data, pagination);
  } catch (error) {
    if (view !== v || isAuthOrAbort(error)) return;
    v.pages.fail();
  }
  render();
  fillScreen();
}

function retry() {
  if (!view) return;
  view.pages.state.failed = false;
  loadNext();
}

/** When the activities do not fill the screen and there is more, load again. */
function fillScreen() {
  if (!view) return;
  const { scroll } = view.refs;
  if (scroll.scrollHeight - scroll.clientHeight < NEAR_BOTTOM_PX) loadNext();
}

function onScroll() {
  if (!view) return;
  const { scroll } = view.refs;
  if (scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < NEAR_BOTTOM_PX) loadNext();
}

// ---------------------------------------------------------------- Selection

function select(activity) {
  if (!view) return;
  view.selected = { id: activity.id, name: activity.name };
  render();
}

function onNext() {
  if (!view || !view.selected) return;
  const { result, badge } = view.params;
  go('checkinTime', { result, badge, activity: view.selected, pages: view.pages });
}

// ---------------------------------------------------------------- Rendering

function render() {
  if (!view) return;
  const { refs, pages, buttons, selected } = view;
  const { state } = pages;

  for (const activity of state.items) {
    let button = buttons.get(activity.id);
    if (!button) {
      button = createActivity(activity);
      buttons.set(activity.id, button);
      refs.activities.append(button);
    }
    const on = Boolean(selected && selected.id === activity.id);
    button.classList.toggle('selected', on);
    button.setAttribute('aria-checked', String(on));
  }

  const { body, footer } = pagesView(state);
  refs.activities.hidden = body !== 'list';
  refs.state.hidden = body === 'list';
  refs.stateSpinner.hidden = body !== 'loading';
  refs.stateText.textContent = body === 'error' ? TEXTS.loadFailed : body === 'empty' ? TEXTS.empty : '';
  refs.stateText.hidden = body === 'loading';
  refs.stateRetry.hidden = body !== 'error';

  refs.footer.hidden = footer === 'hidden';
  refs.footerSpinner.hidden = footer !== 'loading';
  refs.footerText.textContent = footer === 'loading' ? TEXTS.loadingMore : footer === 'error' ? TEXTS.loadFailed : '';
  refs.footerRetry.hidden = footer !== 'error';

  refs.next.disabled = !selected;
}

function createActivity(activity) {
  const holder = document.createElement('div');
  const refs = renderTemplate(holder, 'activity');
  const element = holder.firstElementChild;
  refs.emoji.textContent = activityEmoji(activity);
  refs.name.textContent = activity.name;
  element.addEventListener('click', () => select(activity));
  return element;
}
