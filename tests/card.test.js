// "My card": the states of GET /api/auth/card and the QR code of the card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import jsqrModule from 'jsqr';
import { createApiClient } from '../src/js/api.js';
import {
  CARD_PATH,
  QUIET_ZONE,
  isCardData,
  loadCard,
  memberSince,
  qrModules,
  qrPath,
  qrText,
} from '../src/js/card.js';
import { parseBadge } from '../src/js/qr.js';
import { TEXTS } from '../src/js/screens/myCard.js';
import { FIXTURE_OWN_MEMBER, FIXTURE_SIGNATURE, createFixtureFetch } from '../src/js/fixtures.js';

const jsQR = jsqrModule.default || jsqrModule;

const qr = { registrationNumber: 42, signature: 'a1b2c3d4'.repeat(8) };
const card = {
  member: { registrationNumber: 42, firstName: 'Rebecca', lastName: 'Tata', joinDate: '2025-03-12', photoUrl: '/uploads/members/x.jpg' },
  qr,
};

function client(respond) {
  const calls = [];
  const authFailures = [];
  const api = createApiClient({
    baseUrl: 'https://api.example.org',
    getToken: () => 'tok',
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return respond(url, init);
    },
    onAuthFailure: (kind) => authFailures.push(kind),
  });
  return { request: api.request, calls, authFailures };
}

const json = (status, body) => new Response(JSON.stringify(body), { status });
const refuse = (status, message, code) => json(status, { success: false, message, ...(code ? { code } : {}), data: null });

/** Draws the modules as an RGBA picture (black on white, with the quiet zone) and reads it. */
function decode(modules, scale = 4, quiet = QUIET_ZONE) {
  const size = (modules.length + quiet * 2) * scale;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  modules.forEach((row, y) => row.forEach((dark, x) => {
    if (!dark) return;
    for (let dy = 0; dy < scale; dy++) {
      for (let dx = 0; dx < scale; dx++) {
        const at = (((y + quiet) * scale + dy) * size + (x + quiet) * scale + dx) * 4;
        pixels[at] = pixels[at + 1] = pixels[at + 2] = 0;
      }
    }
  }));
  const found = jsQR(pixels, size, size);
  return found ? found.data : null;
}

// ---------------------------------------------------------------- QR text

test('the QR text is exactly {"registrationNumber":<n>,"signature":"<hex>"}', () => {
  assert.equal(qrText(qr), `{"registrationNumber":42,"signature":"${'a1b2c3d4'.repeat(8)}"}`);
  // Other fields and another key order of the API object do not change the text.
  assert.equal(qrText({ signature: qr.signature, extra: 1, registrationNumber: 42 }), qrText(qr));
});

test('the code encodes a badge: a reader gets the text, and parseBadge the badge', () => {
  const text = qrText(qr);
  const read = decode(qrModules(text));
  assert.equal(read, text);
  assert.deepEqual(parseBadge(read), qr);
});

test('the code of other numbers is read too', () => {
  for (const registrationNumber of [1, 118, 20457]) {
    const badge = { registrationNumber, signature: FIXTURE_SIGNATURE };
    assert.deepEqual(parseBadge(decode(qrModules(qrText(badge)))), badge);
  }
});

test('qrModules: a square of booleans with the finder pattern in the corner', () => {
  const modules = qrModules(qrText(qr));
  assert.ok(modules.length >= 21);
  assert.ok(modules.every((row) => row.length === modules.length && row.every((cell) => typeof cell === 'boolean')));
  assert.deepEqual(modules[0].slice(0, 8), [true, true, true, true, true, true, true, false]);
});

test('qrPath: one unit square per dark module, inside the quiet zone', () => {
  assert.deepEqual(qrPath([[true, false], [true, true]], 4), { size: 10, path: 'M4 4h1v1h-1zM4 5h2v1h-2z' });
  const modules = qrModules(qrText(qr));
  const { size, path } = qrPath(modules);
  assert.equal(size, modules.length + 8);
  // The dark cells of the path are the dark modules.
  const dark = [...path.matchAll(/M(\d+) (\d+)h(\d+)v1/g)].reduce((sum, m) => sum + Number(m[3]), 0);
  assert.equal(dark, modules.flat().filter(Boolean).length);
  for (const m of path.matchAll(/M(\d+) (\d+)h(\d+)/g)) {
    assert.ok(Number(m[1]) >= 4 && Number(m[2]) >= 4 && Number(m[1]) + Number(m[3]) <= size - 4);
  }
});

test('the vendored encoder is the file of the pinned package, with its licence', () => {
  const vendored = fs.readFileSync(new URL('../src/vendor/qrcode.js', import.meta.url), 'utf8');
  assert.match(vendored, /Copyright \(c\) 2009 Kazuhiko Arase/);
  assert.match(vendored, /Licensed under the MIT license/);
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.devDependencies['qrcode-generator'], '2.0.4');
  const installed = new URL('../node_modules/qrcode-generator/dist/qrcode.mjs', import.meta.url);
  assert.equal(vendored, fs.readFileSync(installed, 'utf8'));
});

// ---------------------------------------------------------------- Card states

test('200 → the card with the member and the qr object; GET /api/auth/card without a parameter', async () => {
  const t = client(() => json(200, { success: true, message: 'Member card', data: card }));
  assert.deepEqual(await loadCard(t.request), { state: 'card', member: card.member, qr });
  assert.equal(t.calls[0].url, `https://api.example.org${CARD_PATH}`);
  assert.equal(t.calls[0].init.method, 'GET');
  assert.equal(t.calls[0].init.headers.Authorization, 'Bearer tok');
});

test('404 NO_LINKED_MEMBER → "No member card"', async () => {
  const t = client(() => refuse(404, 'No member linked to this account', 'NO_LINKED_MEMBER'));
  assert.deepEqual(await loadCard(t.request), { state: 'noMember' });
});

for (const [name, respond, kind] of [
  ['404 without the code (route not deployed)', () => refuse(404, 'Not found'), 'invalid'],
  ['500', () => refuse(500, 'Internal server error'), 'server'],
  ['429', () => refuse(429, 'Too many requests'), 'rate_limited'],
  ['network error', () => { throw new TypeError('Failed to fetch'); }, 'network'],
  ['a 200 that is not the card', () => json(200, { success: true, message: 'ok', data: { member: card.member } }), 'server'],
]) {
  test(`${name} → "Cannot load your card" with Retry`, async () => {
    const t = client(respond);
    assert.deepEqual(await loadCard(t.request), { state: 'error', kind });
  });
}

for (const [status, kind] of [[401, 'unauthorized'], [403, 'forbidden']]) {
  test(`${status} → the rule of auth.js, no state`, async () => {
    const t = client(() => refuse(status, `status ${status}`));
    assert.equal(await loadCard(t.request), null);
    assert.deepEqual(t.authFailures, [kind]);
  });
}

test('aborted (the screen was left) → null', async () => {
  const controller = new AbortController();
  const t = client((url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  }));
  const pending = loadCard(t.request, { signal: controller.signal });
  controller.abort();
  assert.equal(await pending, null);
});

test('isCardData: member with a number, qr with a number and a signature', () => {
  assert.equal(isCardData(card), true);
  assert.equal(isCardData({ ...card, member: { ...card.member, joinDate: null, photoUrl: null } }), true);
  assert.equal(isCardData({ member: card.member }), false);
  assert.equal(isCardData({ member: card.member, qr: { registrationNumber: 42, signature: '' } }), false);
  assert.equal(isCardData({ qr }), false);
  assert.equal(isCardData(null), false);
});

test('"Member since": 12 Mar 2025; hidden without a join date', () => {
  assert.equal(memberSince('2025-03-12'), '12 Mar 2025');
  assert.equal(memberSince('2024-12-01'), '1 Dec 2024');
  assert.equal(memberSince('2025-03-12T00:00:00.000Z'), '12 Mar 2025');
  assert.equal(memberSince(null), null);
  assert.equal(memberSince(undefined), null);
  assert.equal(memberSince(''), null);
  assert.equal(memberSince('not a date'), null);
  assert.equal(memberSince('2025-13-40'), null);
});

test('texts of the plan', () => {
  assert.equal(TEXTS.number(42), 'N° 42');
  assert.equal(TEXTS.noCard, 'No member card');
  assert.equal(TEXTS.noCardText, 'No member is linked to this account. Ask an admin to link it.');
  assert.equal(TEXTS.error, 'Cannot load your card');
  assert.equal(TEXTS.errorText, 'The app could not reach iPass. Check the network and try again.');
});

test('fixture API: the card of the linked member; "nolink" has none', async () => {
  const fetchImpl = createFixtureFetch({ latencyMs: 0, liveEveryMs: 0 });
  const api = createApiClient({ baseUrl: 'http://fixture.local', getToken: () => 'fixture-token', fetchImpl });
  const loaded = await loadCard(api.request);
  assert.equal(loaded.state, 'card');
  assert.deepEqual(loaded.qr, { registrationNumber: FIXTURE_OWN_MEMBER, signature: FIXTURE_SIGNATURE });
  assert.deepEqual(parseBadge(qrText(loaded.qr)), loaded.qr);
  assert.equal(memberSince(loaded.member.joinDate), '12 Mar 2025');

  await api.request('POST', '/api/auth/login', { body: { username: 'nolink', password: 'x' }, auth: false });
  assert.deepEqual(await loadCard(api.request), { state: 'noMember' });
});
