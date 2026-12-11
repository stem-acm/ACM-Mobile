// The activities of step 1 "Purpose of visit": the pages of
// GET /api/activities?today=true&isActive=true&limit=10&offset=… and what the screen shows for them. Pure.
//
// The server gives the activities of the check-in page in the order of the kiosk, with
// `pagination: { offset, limit, total, hasMore }`. A page that arrives twice, or an activity
// that moved to another page between two requests, is not listed twice.

export const ACTIVITIES_PATH = '/api/activities';
export const PAGE_SIZE = 10;

/** The emoji of an activity that has none (the same as the kiosk). */
export const DEFAULT_EMOJI = '😊';

/** The query of the page that starts at `offset`. */
export function pageQuery(offset) {
  // `isActive`: as the kiosk, the list has no deactivated activity.
  return { today: true, isActive: true, limit: PAGE_SIZE, offset };
}

/** The emoji shown for an activity. */
export function activityEmoji(activity) {
  const emoji = activity && typeof activity.emoji === 'string' ? activity.emoji.trim() : '';
  return emoji || DEFAULT_EMOJI;
}

function isActivity(value) {
  return Boolean(value && typeof value === 'object' && Number.isFinite(value.id) && typeof value.name === 'string');
}

export function createActivityPages() {
  const state = {
    items: [], // { id, name, emoji }, in the order of the server
    ids: new Set(),
    loaded: false, // the first page arrived
    loading: false,
    failed: false, // the last request failed
    hasMore: false,
    nextOffset: 0,
  };

  return {
    state,

    /** True when a request for the next page can start now. */
    canLoad() {
      return !state.loading && !state.failed && (!state.loaded || state.hasMore);
    },

    /** A request starts (also after "Retry"). */
    start() {
      state.loading = true;
      state.failed = false;
    },

    /**
     * Adds the page that was requested at `nextOffset`.
     * @param {unknown} data  array of activities
     * @param {{ hasMore?: boolean }|null} pagination
     */
    addPage(data, pagination) {
      for (const activity of Array.isArray(data) ? data : []) {
        if (!isActivity(activity) || state.ids.has(activity.id)) continue;
        state.ids.add(activity.id);
        state.items.push({ id: activity.id, name: activity.name, emoji: activity.emoji ?? null });
      }
      state.loaded = true;
      state.loading = false;
      state.failed = false;
      state.hasMore = Boolean(pagination && pagination.hasMore);
      state.nextOffset += PAGE_SIZE;
    },

    /** The request was cancelled (the screen was left): the next one can start. */
    cancel() {
      state.loading = false;
    },

    /** The request failed: the pages already loaded stay. */
    fail() {
      state.loading = false;
      state.failed = true;
    },
  };
}

/**
 * What the screen shows for a state.
 * `body`: `loading` (first page, spinner in the middle), `error` (first page failed: message
 * and Retry in the middle), `empty` ("No activity today") or `list`.
 * `footer` (under the list): `loading` ("Loading more…" with the spinner), `error` (message and
 * Retry) or `hidden` (after the last page, and between two pages).
 */
export function pagesView(state) {
  if (!state.loaded) return { body: state.failed ? 'error' : 'loading', footer: 'hidden' };
  if (state.items.length === 0 && !state.hasMore) return { body: 'empty', footer: 'hidden' };
  if (state.failed) return { body: 'list', footer: 'error' };
  return { body: 'list', footer: state.hasMore && state.loading ? 'loading' : 'hidden' };
}
