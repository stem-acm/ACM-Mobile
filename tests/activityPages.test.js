// Step 1 "Purpose of visit": the pages of the activities API and the states of the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPath } from '../src/js/api.js';
import {
  ACTIVITIES_PATH,
  DEFAULT_EMOJI,
  PAGE_SIZE,
  activityEmoji,
  createActivityPages,
  pageQuery,
  pagesView,
} from '../src/js/activityPages.js';
import { createFixtureFetch } from '../src/js/fixtures.js';

const page = (from, count) => Array.from({ length: count }, (_, i) => ({ id: from + i, name: `Activity ${from + i}`, emoji: null }));
const pagination = (offset, total) => ({ offset, limit: PAGE_SIZE, total, hasMore: offset + PAGE_SIZE < total });

test('the request of a page: GET /api/activities?today=true&isActive=true&limit=10&offset=…', () => {
  assert.equal(buildPath(ACTIVITIES_PATH, pageQuery(0)), '/api/activities?today=true&isActive=true&limit=10&offset=0');
  assert.equal(buildPath(ACTIVITIES_PATH, pageQuery(20)), '/api/activities?today=true&isActive=true&limit=10&offset=20');
});

test('activityEmoji: the emoji of the activity, or the default one of the kiosk', () => {
  assert.equal(activityEmoji({ emoji: '🤖' }), '🤖');
  assert.equal(activityEmoji({ emoji: null }), DEFAULT_EMOJI);
  assert.equal(activityEmoji({ emoji: '  ' }), DEFAULT_EMOJI);
  assert.equal(activityEmoji({}), DEFAULT_EMOJI);
  assert.equal(DEFAULT_EMOJI, '😊');
});

test('before the first page: loading in the middle, no footer', () => {
  const pages = createActivityPages();
  assert.equal(pages.canLoad(), true);
  pages.start();
  assert.equal(pages.canLoad(), false);
  assert.deepEqual(pagesView(pages.state), { body: 'loading', footer: 'hidden' });
});

test('more than 10 activities: three pages, one after the other', () => {
  const pages = createActivityPages();
  pages.start();
  pages.addPage(page(1, 10), pagination(0, 23));
  assert.equal(pages.state.items.length, 10);
  assert.equal(pages.state.nextOffset, 10);
  assert.equal(pages.canLoad(), true);
  assert.deepEqual(pagesView(pages.state), { body: 'list', footer: 'hidden' });

  pages.start();
  assert.deepEqual(pagesView(pages.state), { body: 'list', footer: 'loading' });
  pages.addPage(page(11, 10), pagination(10, 23));
  assert.equal(pages.state.nextOffset, 20);

  pages.start();
  pages.addPage(page(21, 3), pagination(20, 23));
  assert.deepEqual(pages.state.items.map((item) => item.id), Array.from({ length: 23 }, (_, i) => i + 1));
  // After the last page: nothing more to load, the footer is hidden.
  assert.equal(pages.canLoad(), false);
  assert.deepEqual(pagesView(pages.state), { body: 'list', footer: 'hidden' });
});

test('the first page fails: message and Retry in the middle; Retry loads it again', () => {
  const pages = createActivityPages();
  pages.start();
  pages.fail();
  assert.deepEqual(pagesView(pages.state), { body: 'error', footer: 'hidden' });
  assert.equal(pages.canLoad(), false); // no automatic request after a failure
  pages.start(); // Retry
  assert.deepEqual(pagesView(pages.state), { body: 'loading', footer: 'hidden' });
  pages.addPage(page(1, 4), pagination(0, 4));
  assert.equal(pages.state.nextOffset, 10);
  assert.deepEqual(pagesView(pages.state), { body: 'list', footer: 'hidden' });
});

test('a later page fails: the list stays, the footer has the message and Retry at the same offset', () => {
  const pages = createActivityPages();
  pages.start();
  pages.addPage(page(1, 10), pagination(0, 15));
  pages.start();
  pages.fail();
  assert.equal(pages.state.items.length, 10);
  assert.equal(pages.state.nextOffset, 10);
  assert.equal(pages.canLoad(), false);
  assert.deepEqual(pagesView(pages.state), { body: 'list', footer: 'error' });
  pages.start(); // Retry
  assert.deepEqual(pagesView(pages.state), { body: 'list', footer: 'loading' });
  pages.addPage(page(11, 5), pagination(10, 15));
  assert.equal(pages.state.items.length, 15);
  assert.deepEqual(pagesView(pages.state), { body: 'list', footer: 'hidden' });
});

test('no activity today', () => {
  const pages = createActivityPages();
  pages.start();
  pages.addPage([], pagination(0, 0));
  assert.deepEqual(pagesView(pages.state), { body: 'empty', footer: 'hidden' });
  assert.equal(pages.canLoad(), false);
});

test('an activity that arrives twice is listed once; a broken item is left out', () => {
  const pages = createActivityPages();
  pages.start();
  pages.addPage([{ id: 1, name: 'A', emoji: '🤖' }, { id: 2, name: 'B' }, { name: 'no id' }, null], pagination(0, 12));
  pages.start();
  pages.addPage([{ id: 2, name: 'B' }, { id: 3, name: 'C', emoji: null }], pagination(10, 12));
  assert.deepEqual(pages.state.items, [
    { id: 1, name: 'A', emoji: '🤖' },
    { id: 2, name: 'B', emoji: null },
    { id: 3, name: 'C', emoji: null },
  ]);
});

test('a body that is not a list, or no pagination: loaded, nothing more', () => {
  const pages = createActivityPages();
  pages.start();
  pages.addPage(null, null);
  assert.deepEqual(pagesView(pages.state), { body: 'empty', footer: 'hidden' });
});

test('a cancelled request (the screen was left) lets the next one start', () => {
  const pages = createActivityPages();
  pages.start();
  pages.addPage(page(1, 10), pagination(0, 23));
  pages.start();
  pages.cancel();
  assert.equal(pages.canLoad(), true);
  assert.deepEqual(pagesView(pages.state), { body: 'list', footer: 'hidden' });
});

test('fixture API: the 22 active activities of today in pages of 10', async () => {
  const fetchImpl = createFixtureFetch({ latencyMs: 0, liveEveryMs: 0 });
  const get = async (offset) => {
    const response = await fetchImpl(`http://x${buildPath(ACTIVITIES_PATH, pageQuery(offset))}`, { headers: { Authorization: 'Bearer fixture-token' } });
    return response.json();
  };
  const pages = createActivityPages();
  while (pages.canLoad()) {
    const offset = pages.state.nextOffset;
    pages.start();
    const body = await get(offset);
    assert.deepEqual(body.pagination, { offset, limit: 10, total: 22, hasMore: offset + 10 < 22 });
    pages.addPage(body.data, body.pagination);
  }
  assert.equal(pages.state.items.length, 22);
  assert.equal(pages.state.nextOffset, 30);
});
