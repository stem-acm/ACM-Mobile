// "My card": the member card of the signed-in account (GET /api/auth/card) and its QR code.
// Pure apart from the `request` function given by the caller.
//
//   200                        → the card: member and `qr`
//   404 NO_LINKED_MEMBER       → "No member card" (the account has no linked member)
//   another error              → "Cannot load your card" with Retry
//   unauthorized, forbidden    → null: the 401/403 rule of api.js/auth.js already navigates
//   aborted                    → null: the screen was left during the request
//
// The QR code holds exactly the JSON text `{"registrationNumber":<n>,"signature":"<hex>"}` of
// the `qr` object: the text of the printed card, that `parseBadge` (qr.js) and the kiosk read.
// The card is not stored: it is loaded each time the screen opens.

import { ApiError } from './api.js';
import { qrcode } from '../vendor/qrcode.js';

export const CARD_PATH = '/api/auth/card';
export const NO_LINKED_MEMBER = 'NO_LINKED_MEMBER';

/** Light modules around the code, on each side (the quiet zone of the QR standard). */
export const QUIET_ZONE = 4;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The text of the QR code of a `qr` object. */
export function qrText(qr) {
  return JSON.stringify({ registrationNumber: qr.registrationNumber, signature: qr.signature });
}

/** True when `data` is the card of GET /api/auth/card. */
export function isCardData(data) {
  if (!data || typeof data !== 'object') return false;
  const { member, qr } = data;
  if (!member || typeof member !== 'object' || !Number.isFinite(member.registrationNumber)) return false;
  if (!qr || typeof qr !== 'object' || !Number.isSafeInteger(qr.registrationNumber)) return false;
  return typeof qr.signature === 'string' && qr.signature !== '';
}

/**
 * The join date as `12 Mar 2025`, or null when the member has none. The date is the calendar
 * day of the text (`2025-03-12`, or an ISO instant that starts with it): no time zone.
 */
export function memberSince(joinDate) {
  if (typeof joinDate !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(joinDate.trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** The state of an error of the card request (see the table above), or null. */
export function stateForError(error) {
  const kind = error instanceof ApiError ? error.kind : 'network';
  if (kind === 'unauthorized' || kind === 'forbidden' || kind === 'aborted') return null;
  if (error instanceof ApiError && error.status === 404 && error.code === NO_LINKED_MEMBER) {
    return { state: 'noMember' };
  }
  return { state: 'error', kind };
}

/**
 * Loads the card. Returns `{ state: 'card', member, qr }`, `{ state: 'noMember' }`,
 * `{ state: 'error', kind }`, or null. Never throws.
 */
export async function loadCard(request, { signal } = {}) {
  let data;
  try {
    ({ data } = await request('GET', CARD_PATH, { signal }));
  } catch (error) {
    return stateForError(error);
  }
  if (!isCardData(data)) return { state: 'error', kind: 'server' };
  return { state: 'card', member: data.member, qr: data.qr };
}

/**
 * The modules of the QR code of a text: rows of booleans, `true` = dark. The size of the code
 * is the smallest that holds the text (error correction M).
 */
export function qrModules(text) {
  const code = qrcode(0, 'M');
  code.addData(text, 'Byte');
  code.make();
  const count = code.getModuleCount();
  return Array.from({ length: count }, (_, row) =>
    Array.from({ length: count }, (_, col) => code.isDark(row, col))
  );
}

/**
 * The picture of the modules as an SVG path of unit squares, with the quiet zone:
 * `{ size, path }`, `size` being the side of the view box (modules + two quiet zones).
 */
export function qrPath(modules, quiet = QUIET_ZONE) {
  let path = '';
  modules.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x++;
        continue;
      }
      let end = x;
      while (end < row.length && row[end]) end++;
      path += `M${x + quiet} ${y + quiet}h${end - x}v1h${x - end}z`;
      x = end;
    }
  });
  return { size: modules.length + quiet * 2, path };
}
