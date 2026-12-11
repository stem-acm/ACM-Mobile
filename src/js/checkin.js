// Check-in of another member: what follows a scan in check-in mode and the answer of
// POST /api/checkins. Pure apart from the `request` function given by the caller.
//
// After the scan the badge is verified first (verify.js):
//   the member is the member of the session  → "Own badge" screen, no check-in step
//   NOT_CHECKED_IN                           → step 1 "Purpose of visit"
//   CHECKED_IN                               → green screen "Already checked in"
//   NO_SLOT, INVALID_BADGE, error            → screens 4c, 4d, 4e
//
// POST /api/checkins (`source: "mobile"`: the server then writes the audit log):
//   created                        → green screen "Checked in"
//   403 with the code OWN_BADGE    → "Own badge" screen
//   another refusal (4xx)          → the badge is verified again and the screen of that answer
//                                    is shown; still NOT_CHECKED_IN → step 1 with the message
//                                    of the server in a notice
//   network, timeout, 5xx, 429     → "Cannot check in" with Retry (the same check-in again)
//   401, 403 without the code      → null: the 401/403 rule of api.js/auth.js already navigates
//   aborted                        → null: the screen was left during the request

import { ApiError } from './api.js';
import { variantOf, verifyBadge } from './verify.js';

export const CHECKIN_PATH = '/api/checkins';
export const CHECKIN_SOURCE = 'mobile';
export const OWN_BADGE = 'OWN_BADGE';

/** `mode` of the scanner and of the result screen in the check-in flow. */
export const CHECKIN_MODE = 'checkin';

/** True for params of the scanner or of the result screen in check-in mode. */
export function isCheckinMode(params) {
  return Boolean(params && params.mode === CHECKIN_MODE);
}

/**
 * True when `member` is the member linked to the signed-in account. An account with no linked
 * member (`memberId` null) is not concerned.
 */
export function isOwnMember(member, memberId) {
  return Boolean(member) && Number.isSafeInteger(memberId) && member.registrationNumber === memberId;
}

/** Params of the result screen "Own badge". */
export function ownBadgeParams(member) {
  return { ownBadge: true, member, mode: CHECKIN_MODE };
}

/** Params of the green result screen "Checked in" after a created check-in. */
export function createdParams(checkin, data) {
  const row = data && typeof data === 'object' ? data : {};
  return {
    result: {
      ...checkin.result,
      status: 'CHECKED_IN',
      checkIn: {
        id: row.id ?? null,
        time: row.checkInTime ?? null,
        activity: (row.Activity && row.Activity.name) || checkin.activity.name,
      },
    },
    badge: checkin.badge,
    mode: CHECKIN_MODE,
    created: true,
  };
}

/** Params of the result screen "Cannot check in": Retry sends `checkin` again. */
export function cannotCheckInParams(checkin, kind) {
  return { checkinError: true, kind, checkin, badge: checkin.badge, mode: CHECKIN_MODE };
}

/**
 * The variant of result params: `own`, `cannotCheckIn`, or a variant of verify.js (`4a`–`4e`).
 */
export function resultVariant(params) {
  if (!params) return null;
  if (params.ownBadge) return 'own';
  if (params.checkinError) return 'cannotCheckIn';
  return variantOf(params);
}

/**
 * Where a verify answer leads in check-in mode: `{ screen, params }`, or null when the screen
 * must not change (`verifyParams` is null: 401/403, request aborted).
 * @param {object|null} verifyParams  what `verifyBadge` returned
 * @param {number|null} memberId  the member linked to the signed-in account
 * @param {{ notice?: string }} [options]  message shown at the top of step 1
 */
export function scanTarget(verifyParams, memberId, { notice = '' } = {}) {
  if (!verifyParams) return null;
  const { result, badge } = verifyParams;
  if (!verifyParams.error && result) {
    if (isOwnMember(result.member, memberId)) {
      return { screen: 'result', params: ownBadgeParams(result.member) };
    }
    if (result.status === 'NOT_CHECKED_IN') {
      return { screen: 'checkinActivity', params: notice ? { result, badge, notice } : { result, badge } };
    }
  }
  return { screen: 'result', params: { ...verifyParams, mode: CHECKIN_MODE } };
}

/**
 * The body of POST /api/checkins.
 * @param {{ badge: { registrationNumber: number, signature: string }, activity: { id: number }, checkOutTime: string }} checkin
 */
export function checkinBody(checkin) {
  return {
    registrationNumber: checkin.badge.registrationNumber,
    signature: checkin.badge.signature,
    activityId: checkin.activity.id,
    checkOutTime: checkin.checkOutTime,
    source: CHECKIN_SOURCE,
  };
}

/** The outcome of an error of POST /api/checkins (see the table above), or null. */
export function outcomeForError(error) {
  const kind = error instanceof ApiError ? error.kind : 'network';
  if (kind === 'forbidden' && error.code === OWN_BADGE) return { kind: 'ownBadge' };
  if (kind === 'unauthorized' || kind === 'forbidden' || kind === 'aborted') return null;
  if (kind === 'invalid') return { kind: 'refused', message: error.message };
  // rate_limited, server, timeout, network, and anything unexpected.
  return { kind: 'unreachable', errorKind: kind };
}

/**
 * Sends the check-in. Returns `{ kind: 'created', data }`, `{ kind: 'ownBadge' }`,
 * `{ kind: 'refused', message }`, `{ kind: 'unreachable', errorKind }`, or null. Never throws.
 */
export async function createCheckin(request, checkin, { signal } = {}) {
  try {
    const { data } = await request('POST', CHECKIN_PATH, {
      body: checkinBody(checkin),
      refusalCodes: [OWN_BADGE],
      signal,
    });
    return { kind: 'created', data };
  } catch (error) {
    return outcomeForError(error);
  }
}

/**
 * Sends the check-in and returns the screen that follows: `{ screen, params }`, or null when
 * the screen must not change. A refusal verifies the badge again. Never throws.
 * @param {Function} request
 * @param {{ result: object, badge: object, activity: { id: number, name: string }, checkOutTime: string }} checkin
 *   `result` is the verify answer that opened step 1 (member, slot)
 * @param {number|null} memberId  the member linked to the signed-in account
 */
export async function submitCheckin(request, checkin, memberId, { signal } = {}) {
  const outcome = await createCheckin(request, checkin, { signal });
  if (!outcome) return null;
  if (outcome.kind === 'created') return { screen: 'result', params: createdParams(checkin, outcome.data) };
  if (outcome.kind === 'ownBadge') return { screen: 'result', params: ownBadgeParams(checkin.result.member) };
  if (outcome.kind === 'unreachable') {
    return { screen: 'result', params: cannotCheckInParams(checkin, outcome.errorKind) };
  }
  const verified = await verifyBadge(request, checkin.badge, { signal });
  return scanTarget(verified, memberId, { notice: outcome.message });
}
