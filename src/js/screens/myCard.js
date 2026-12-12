// Screen "My card": the digital member card of the signed-in account (card.js).
//
// Header: back arrow (→ list, as the Android back button) and "My card". A white card: the
// navy band of the web app, the photo, the name, the number, "Member since", then the QR code
// of the printed card and "Show this code at the kiosk". States: loading, no linked member,
// error with Retry. The screen brightness is at the maximum while the screen is shown; it
// returns to the earlier value at unmount and when the app is paused (brightness.js).

import { go } from '../nav.js';
import { api } from '../api.js';
import { getBrightness, setBrightness } from '../native.js';
import * as photos from '../photos.js';
import { memberName } from '../format.js';
import { createBrightness } from '../brightness.js';
import { loadCard, memberSince, qrModules, qrPath, qrText } from '../card.js';
import { renderTemplate } from './dom.js';

export const TEXTS = Object.freeze({
  number: (n) => `N° ${n}`,
  noCard: 'No member card',
  noCardText: 'No member is linked to this account. Ask an admin to link it.',
  error: 'Cannot load your card',
  errorText: 'The app could not reach iPass. Check the network and try again.',
});

const SVG_NS = 'http://www.w3.org/2000/svg';

let view = null;

export function mount(root) {
  const refs = renderTemplate(root, 'myCard');
  view = {
    refs,
    controller: null,
    brightness: createBrightness({ get: getBrightness, set: setBrightness }),
  };
  refs.back.addEventListener('click', () => go('list'));
  refs.retry.addEventListener('click', load);
  refs.photo.addEventListener('error', () => {
    if (!refs.photo.src.endsWith(photos.DEFAULT_AVATAR)) refs.photo.src = photos.DEFAULT_AVATAR;
  });
  view.brightness.raise();
  load();
}

export async function unmount() {
  if (!view) return;
  const v = view;
  view = null;
  if (v.controller) v.controller.abort();
  await v.brightness.restore();
}

/** App paused: the earlier brightness. */
export async function pause() {
  if (view) await view.brightness.restore();
}

/** App resumed: the maximum again. */
export function resume() {
  if (view) view.brightness.raise();
}

async function load() {
  const v = view;
  if (!v) return;
  if (v.controller) v.controller.abort();
  v.controller = new AbortController();
  const { signal } = v.controller;
  show('loading');
  const card = await loadCard(api.request, { signal });
  if (view !== v || signal.aborted || !card) return; // left, or the 401/403 rule navigated
  if (card.state === 'card') renderCard(card);
  show(card.state);
}

/** Shows one state: `loading`, `card`, `noMember` or `error`. */
function show(state) {
  const { refs } = view;
  refs.loading.hidden = state !== 'loading';
  refs.card.hidden = state !== 'card';
  refs.message.hidden = state !== 'noMember' && state !== 'error';
  refs.messageIcon.hidden = state !== 'noMember';
  refs.retry.hidden = state !== 'error';
  if (state === 'noMember') {
    refs.messageTitle.textContent = TEXTS.noCard;
    refs.messageText.textContent = TEXTS.noCardText;
  } else if (state === 'error') {
    refs.messageTitle.textContent = TEXTS.error;
    refs.messageText.textContent = TEXTS.errorText;
  }
}

function renderCard({ member, qr }) {
  const v = view;
  const { refs } = v;
  refs.name.textContent = memberName(member);
  refs.number.textContent = TEXTS.number(member.registrationNumber);
  const since = memberSince(member.joinDate);
  refs.since.hidden = !since;
  refs.sinceDate.textContent = since || '';
  refs.photo.src = photos.DEFAULT_AVATAR;
  photos.load(member.photoUrl).then((url) => {
    if (view === v && url !== photos.DEFAULT_AVATAR) refs.photo.src = url;
  });
  refs.qr.replaceChildren(qrSvg(qrText(qr)));
}

/** The QR code of a text as an SVG: black modules on a white square, quiet zone included. */
function qrSvg(text) {
  const { size, path } = qrPath(qrModules(text));
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR code of your member card');
  const background = document.createElementNS(SVG_NS, 'rect');
  background.setAttribute('width', String(size));
  background.setAttribute('height', String(size));
  background.setAttribute('fill', '#FFFFFF');
  const modules = document.createElementNS(SVG_NS, 'path');
  modules.setAttribute('d', path);
  modules.setAttribute('fill', '#000000');
  svg.append(background, modules);
  return svg;
}
