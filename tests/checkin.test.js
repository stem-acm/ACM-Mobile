// Check-in of another member: what follows a scan in check-in mode, and the answers of
// POST /api/checkins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApiClient } from '../src/js/api.js';
import {
  CHECKIN_MODE,
  CHECKIN_PATH,
  cannotCheckInParams,
  checkinBody,
  createCheckin,
  createdParams,
  isCheckinMode,
  isOwnMember,
  ownBadgeParams,
  resultVariant,
  scanTarget,
  submitCheckin,
} from '../src/js/checkin.js';
import { VERIFY_PATH, notABadgeParams } from '../src/js/verify.js';
import { TEXTS as RESULT_TEXTS, checkedInTitle } from '../src/js/screens/result.js';
import { scannerTexts } from '../src/js/screens/scanner.js';
import { TEXTS as STEP1_TEXTS } from '../src/js/screens/checkinActivity.js';
import { TEXTS as STEP2_TEXTS, submitLabel } from '../src/js/screens/checkinTime.js';
import {
  FIXTURE_OWN_MEMBER,
  FIXTURE_SIGNATURE,
  cannotVerify,
  createFixtureFetch,
  simulatedCheckinScans,
  verifyResults,
} from '../src/js/fixtures.js';

const badge = { registrationNumber: 18, signature: 'b'.repeat(64) };
const member = { registrationNumber: 18, firstName: 'Tiana', lastName: 'Rabe', photoUrl: null };
const verified = (status) => ({ ...verifyResults[status], member: verifyResults[status].member && member });
const checkin = {
  result: verified('NOT_CHECKED_IN'),
  badge,
  activity: { id: 3, name: 'Robotics' },
  checkOutTime: '2026-11-20T09:00:00.000Z',
};

/** A request function backed by the real API client and a fake fetch. */
function client(respond) {
  const calls = [];
  const authFailures = [];
  const api = createApiClient({
    baseUrl: 'https://api.example.org',
    getToken: () => 'tok',
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined });
      return respond(url, init, calls.length);
    },
    onAuthFailure: (kind) => authFailures.push(kind),
  });
  return { request: api.request, calls, authFailures };
}

const json = (status, body) => new Response(JSON.stringify(body), { status });
const ok = (data, status = 200) => json(status, { success: true, message: 'ok', data });
const refuse = (status, message, code) => json(status, { success: false, message, ...(code ? { code } : {}), data: null });
const ownBadge = () => refuse(403, 'You cannot check in your own badge', 'OWN_BADGE');
const createdRow = { id: 1301, registrationNumber: 18, activityId: 3, checkInTime: '2026-11-20T07:31:00.000Z', Activity: { id: 3, name: 'Robotics' } };

// ---------------------------------------------------------------- After the scan

test('scan, the member of the answer is the member of the session → "Own badge", no step', () => {
  for (const status of ['NOT_CHECKED_IN', 'CHECKED_IN', 'NO_SLOT']) {
    const target = scanTarget({ result: verified(status), badge }, 18);
    assert.deepEqual(target, { screen: 'result', params: { ownBadge: true, member, mode: 'checkin' } });
    assert.equal(resultVariant(target.params), 'own');
  }
});

test('scan, NOT_CHECKED_IN → step 1 with the verify answer and the badge', () => {
  const result = verified('NOT_CHECKED_IN');
  assert.deepEqual(scanTarget({ result, badge }, 7), { screen: 'checkinActivity', params: { result, badge } });
});

test('scan, an account with no linked member is not concerned by the own-badge rule', () => {
  const result = verified('NOT_CHECKED_IN');
  assert.equal(scanTarget({ result, badge }, null).screen, 'checkinActivity');
  assert.equal(isOwnMember(member, null), false);
  assert.equal(isOwnMember(member, undefined), false);
  assert.equal(isOwnMember(null, 18), false);
  assert.equal(isOwnMember(member, 18), true);
  assert.equal(isOwnMember(member, 19), false);
});

test('scan, CHECKED_IN → the green screen with the title "Already checked in"', () => {
  const target = scanTarget({ result: verified('CHECKED_IN'), badge }, 7);
  assert.equal(target.screen, 'result');
  assert.equal(target.params.mode, 'checkin');
  assert.equal(resultVariant(target.params), '4a');
  assert.equal(checkedInTitle(target.params), 'Already checked in');
  assert.equal(target.params.result.checkIn.activity, 'Robotics');
});

for (const [status, variant] of [['NO_SLOT', '4c'], ['INVALID_BADGE', '4d']]) {
  test(`scan, ${status} → the existing screen ${variant} in check-in mode`, () => {
    const target = scanTarget({ result: verified(status), badge }, 18 + 1);
    assert.equal(target.screen, 'result');
    assert.equal(target.params.mode, 'checkin');
    assert.equal(resultVariant(target.params), variant);
  });
}

test('scan, not an iPass QR code → 4d in check-in mode', () => {
  const params = { ...notABadgeParams(), mode: CHECKIN_MODE };
  assert.equal(resultVariant(params), '4d');
  assert.equal(isCheckinMode(params), true);
});

test('scan, error → 4e in check-in mode with the badge; null stays null', () => {
  const target = scanTarget({ error: true, kind: 'network', badge }, 18);
  assert.deepEqual(target, { screen: 'result', params: { error: true, kind: 'network', badge, mode: 'checkin' } });
  assert.equal(resultVariant(target.params), '4e');
  assert.equal(scanTarget(null, 18), null);
});

test('badge check (no mode): the title of 4a stays "Checked in"', () => {
  assert.equal(checkedInTitle({ result: verified('CHECKED_IN'), badge }), 'Checked in');
  assert.equal(isCheckinMode({ result: verified('CHECKED_IN'), badge }), false);
  assert.equal(isCheckinMode(undefined), false);
});

// ---------------------------------------------------------------- POST /api/checkins

test('the check-in body: badge, activity, leaving time and source "mobile"', async () => {
  assert.deepEqual(checkinBody(checkin), {
    registrationNumber: 18,
    signature: 'b'.repeat(64),
    activityId: 3,
    checkOutTime: '2026-11-20T09:00:00.000Z',
    source: 'mobile',
  });
  const t = client(() => ok(createdRow, 201));
  await createCheckin(t.request, checkin);
  assert.equal(t.calls[0].url, `https://api.example.org${CHECKIN_PATH}`);
  assert.equal(t.calls[0].method, 'POST');
  assert.deepEqual(t.calls[0].body, checkinBody(checkin));
});

test('created → the green "Checked in" screen with the member and the activity', async () => {
  const t = client(() => ok(createdRow, 201));
  const target = await submitCheckin(t.request, checkin, 7);
  assert.equal(t.calls.length, 1);
  assert.equal(target.screen, 'result');
  assert.equal(resultVariant(target.params), '4a');
  assert.equal(checkedInTitle(target.params), 'Checked in');
  assert.equal(target.params.mode, 'checkin');
  assert.deepEqual(target.params.result.member, member);
  assert.deepEqual(target.params.result.slot, checkin.result.slot);
  assert.deepEqual(target.params.result.checkIn, { id: 1301, time: '2026-11-20T07:31:00.000Z', activity: 'Robotics' });
  assert.deepEqual(target.params.badge, badge);
});

test('created with a body without the activity: the chosen activity is shown', () => {
  assert.equal(createdParams(checkin, null).result.checkIn.activity, 'Robotics');
  assert.equal(createdParams(checkin, { id: 5, Activity: { name: 'Robotics lab' } }).result.checkIn.activity, 'Robotics lab');
});

test('403 with the code OWN_BADGE → "Own badge", the session goes on', async () => {
  const t = client(ownBadge);
  const target = await submitCheckin(t.request, checkin, 18);
  assert.deepEqual(target, { screen: 'result', params: ownBadgeParams(member) });
  assert.deepEqual(t.authFailures, []);
  assert.equal(t.calls.length, 1);
});

for (const [status, kind] of [[401, 'unauthorized'], [403, 'forbidden']]) {
  test(`${status} without the code → the rule of auth.js, no screen from the flow`, async () => {
    const t = client(() => refuse(status, `status ${status}`));
    assert.equal(await submitCheckin(t.request, checkin, 7), null);
    assert.deepEqual(t.authFailures, [kind]);
    assert.equal(t.calls.length, 1);
  });
}

/** Answers the check-in with a refusal, then the verification with `status`. */
const refusedThen = (refusal, verifyAnswer) => (url) =>
  url.endsWith(VERIFY_PATH) ? verifyAnswer() : refusal();

test('refusal, verify says CHECKED_IN → "Already checked in"', async () => {
  const t = client(refusedThen(() => refuse(400, 'Already scanned for this half day'), () => ok(verified('CHECKED_IN'))));
  const target = await submitCheckin(t.request, checkin, 7);
  assert.deepEqual(t.calls.map((call) => call.url.replace('https://api.example.org', '')), [CHECKIN_PATH, VERIFY_PATH]);
  assert.deepEqual(t.calls[1].body, { registrationNumber: 18, signature: 'b'.repeat(64) });
  assert.equal(resultVariant(target.params), '4a');
  assert.equal(checkedInTitle(target.params), 'Already checked in');
});

test('refusal, verify says NO_SLOT → "No check-in slot now" in check-in mode', async () => {
  const t = client(refusedThen(() => refuse(400, 'Check-in is closed now'), () => ok(verified('NO_SLOT'))));
  const target = await submitCheckin(t.request, checkin, 7);
  assert.equal(resultVariant(target.params), '4c');
  assert.equal(target.params.mode, 'checkin');
});

for (const [status, message] of [[409, 'This activity is inactive'], [404, 'Activity not found'], [400, 'Check-out time must be after check-in time'], [422, 'Validation failed']]) {
  test(`refusal ${status}, verify still says NOT_CHECKED_IN → step 1 with "${message}"`, async () => {
    const result = verified('NOT_CHECKED_IN');
    const t = client(refusedThen(() => refuse(status, message), () => ok(result)));
    const target = await submitCheckin(t.request, checkin, 7);
    assert.deepEqual(target, { screen: 'checkinActivity', params: { result, badge, notice: message } });
  });
}

test('refusal, verify cannot be reached → "Cannot verify" in check-in mode', async () => {
  const t = client(refusedThen(() => refuse(400, 'Already scanned for this half day'), () => refuse(503, 'down')));
  const target = await submitCheckin(t.request, checkin, 7);
  assert.deepEqual(target, { screen: 'result', params: { error: true, kind: 'server', badge, mode: 'checkin' } });
});

test('refusal, verify says INVALID_BADGE or the own member → that screen', async () => {
  const invalid = client(refusedThen(() => refuse(400, 'Invalid QR code signature'), () => ok(verifyResults.INVALID_BADGE)));
  assert.equal(resultVariant((await submitCheckin(invalid.request, checkin, 7)).params), '4d');
  const own = client(refusedThen(() => refuse(400, 'x'), () => ok(verified('NOT_CHECKED_IN'))));
  assert.equal(resultVariant((await submitCheckin(own.request, checkin, 18)).params), 'own');
});

for (const [name, respond, kind] of [
  ['500', () => refuse(500, 'Internal server error'), 'server'],
  ['503 with an HTML body', () => new Response('<html>Bad gateway</html>', { status: 503 }), 'server'],
  ['429', () => refuse(429, 'Too many requests'), 'rate_limited'],
  ['network error', () => { throw new TypeError('Failed to fetch'); }, 'network'],
  ['a 201 that is not the envelope', () => new Response('<html>portal</html>', { status: 201 }), 'server'],
]) {
  test(`${name} → "Cannot check in" with the same check-in for Retry, no verification`, async () => {
    const t = client(respond);
    const target = await submitCheckin(t.request, checkin, 7);
    assert.deepEqual(target, { screen: 'result', params: cannotCheckInParams(checkin, kind) });
    assert.equal(resultVariant(target.params), 'cannotCheckIn');
    assert.equal(target.params.checkin, checkin);
    assert.equal(target.params.badge.registrationNumber, 18);
    assert.equal(t.calls.length, 1);
  });
}

test('timeout → "Cannot check in"', async () => {
  const api = createApiClient({
    baseUrl: 'https://api.example.org',
    getToken: () => 'tok',
    defaultTimeoutMs: 10,
    fetchImpl: (url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }),
  });
  const target = await submitCheckin(api.request, checkin, 7);
  assert.equal(target.params.checkinError, true);
  assert.equal(target.params.kind, 'timeout');
});

test('aborted (the screen was left) → null', async () => {
  const controller = new AbortController();
  const t = client((url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  }));
  const pending = submitCheckin(t.request, checkin, 7, { signal: controller.signal });
  controller.abort();
  assert.equal(await pending, null);
});

test('Retry of "Cannot check in" sends the same check-in again', async () => {
  const t = client((url, init, n) => (n === 1 ? refuse(500, 'down') : ok(createdRow, 201)));
  const first = await submitCheckin(t.request, checkin, 7);
  const second = await submitCheckin(t.request, first.params.checkin, 7);
  assert.deepEqual(t.calls[1].body, t.calls[0].body);
  assert.equal(checkedInTitle(second.params), 'Checked in');
});

// ---------------------------------------------------------------- Texts

test('texts of the plan', () => {
  assert.deepEqual(scannerTexts({ mode: 'checkin' }), { title: 'Check in a member', hint: 'Scan the badge of the member to check in' });
  assert.deepEqual(scannerTexts({}), { title: 'Badge check', hint: 'Point the back camera at the QR code on the badge' });
  assert.equal(RESULT_TEXTS.checkInNext, 'Check in next');
  assert.equal(RESULT_TEXTS.scanNext, 'Scan next');
  assert.equal(RESULT_TEXTS.ownBadge, 'This is your badge');
  assert.equal(RESULT_TEXTS.ownBadgeSubtitle, "You can't check yourself in from the app");
  assert.equal(RESULT_TEXTS.scanAtKiosk, 'Scan your card at the kiosk.');
  assert.equal(RESULT_TEXTS.cannotCheckIn, 'Cannot check in');
  assert.equal(RESULT_TEXTS.cannotVerifyText, 'The app could not reach iPass. Check the network and try again.');
  assert.equal(STEP1_TEXTS.member(18), 'Member #18');
  assert.equal(STEP1_TEXTS.loadingMore, 'Loading more…');
  assert.equal(STEP1_TEXTS.loadFailed, 'Cannot load the activities');
  assert.equal(STEP1_TEXTS.empty, 'No activity today');
  assert.equal(STEP2_TEXTS.slotEnds('12:00'), 'Slot ends at 12:00');
  assert.equal(STEP2_TEXTS.checkingIn, 'Checking in…');
});

test('step 2 button: "Check in <first name>"', () => {
  assert.equal(submitLabel(member), 'Check in Tiana');
  assert.equal(submitLabel({ registrationNumber: 3, firstName: ' ', lastName: 'Rabe' }), 'Check in RABE');
});

// ---------------------------------------------------------------- Local build

test('simulate box in check-in mode: the outcomes of the flow', () => {
  assert.deepEqual(simulatedCheckinScans.map((item) => [item.label, item.screen, item.screen === 'result' ? resultVariant(item.params) : null]), [
    ['Step 1', 'checkinActivity', null],
    ['Already in', 'result', '4a'],
    ['Own badge', 'result', 'own'],
    ['No slot', 'result', '4c'],
    ['Invalid', 'result', '4d'],
    ['Offline', 'result', '4e'],
    ['Checked in', 'result', '4a'],
    ['Cannot check in', 'result', 'cannotCheckIn'],
  ]);
  for (const item of simulatedCheckinScans.filter((scan) => scan.screen === 'result')) {
    assert.equal(isCheckinMode(item.params), true, item.label);
  }
  assert.equal(checkedInTitle(simulatedCheckinScans[1].params), 'Already checked in');
  assert.equal(checkedInTitle(simulatedCheckinScans[6].params), 'Checked in');
  assert.deepEqual(simulatedCheckinScans[5].params, { ...cannotVerify, mode: 'checkin' });
});

test('fixture API: own badge refused, a check-in created once, then "Already checked in"', async () => {
  const fetchImpl = createFixtureFetch({ latencyMs: 0, liveEveryMs: 0 });
  const api = createApiClient({ baseUrl: 'http://fixture.local', getToken: () => 'fixture-token', fetchImpl });
  const { data: user } = await api.request('GET', '/api/auth/token');
  assert.equal(user.memberId, FIXTURE_OWN_MEMBER);
  const of = (registrationNumber) => ({
    result: verifyResults.NOT_CHECKED_IN,
    badge: { registrationNumber, signature: FIXTURE_SIGNATURE },
    activity: { id: 101, name: 'Robotics' },
    checkOutTime: '2026-11-20T09:00:00.000Z',
  });

  assert.equal(resultVariant((await submitCheckin(api.request, of(FIXTURE_OWN_MEMBER), user.memberId)).params), 'own');
  assert.equal(resultVariant((await submitCheckin(api.request, of(21), user.memberId)).params), 'cannotCheckIn');

  const created = await submitCheckin(api.request, of(18), user.memberId);
  assert.equal(checkedInTitle(created.params), 'Checked in');
  const again = await submitCheckin(api.request, of(18), user.memberId);
  assert.equal(checkedInTitle(again.params), 'Already checked in');
  assert.equal(again.params.result.checkIn.activity, 'Robotics');
});

test('fixture API: the inactive activity is refused → step 1 with the message of the server', async () => {
  const fetchImpl = createFixtureFetch({ latencyMs: 0, liveEveryMs: 0 });
  const api = createApiClient({ baseUrl: 'http://fixture.local', getToken: () => 'fixture-token', fetchImpl });
  const target = await submitCheckin(api.request, {
    result: verifyResults.NOT_CHECKED_IN,
    badge: { registrationNumber: 18, signature: FIXTURE_SIGNATURE },
    activity: { id: 119, name: 'Old workshop (inactive)' },
    checkOutTime: '2026-11-20T09:00:00.000Z',
  }, FIXTURE_OWN_MEMBER);
  assert.equal(target.screen, 'checkinActivity');
  assert.equal(target.params.notice, 'This activity is inactive');
});
