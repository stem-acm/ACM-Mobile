// Screen brightness of "My card".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BRIGHTNESS, createBrightness } from '../src/js/brightness.js';

/** A fake screen: `value` is the brightness, `log` the calls. */
function screen(value) {
  const state = { value, log: [] };
  return {
    state,
    get: async () => {
      state.log.push('get');
      return state.value;
    },
    set: async (next) => {
      state.log.push(`set ${next}`);
      state.value = next;
    },
  };
}

test('raise goes to the maximum; restore returns to the earlier value', async () => {
  const s = screen(0.35);
  const brightness = createBrightness(s);
  await brightness.raise();
  assert.equal(s.state.value, MAX_BRIGHTNESS);
  assert.equal(brightness.raised, true);
  await brightness.restore();
  assert.equal(s.state.value, 0.35);
  assert.equal(brightness.raised, false);
  assert.deepEqual(s.state.log, ['get', 'set 1', 'set 0.35']);
});

test('Android: -1 (the brightness of the phone settings) is given back', async () => {
  const s = screen(-1);
  const brightness = createBrightness(s);
  await brightness.raise();
  await brightness.restore();
  assert.equal(s.state.value, -1);
});

test('pause and resume: restore, then the maximum again, then the earlier value at exit', async () => {
  const s = screen(0.5);
  const brightness = createBrightness(s);
  await brightness.raise(); // mount
  await brightness.restore(); // pause
  assert.equal(s.state.value, 0.5);
  await brightness.raise(); // resume
  assert.equal(s.state.value, 1);
  await brightness.restore(); // unmount
  assert.equal(s.state.value, 0.5);
});

test('a second raise does not keep the maximum as the earlier value', async () => {
  const s = screen(0.2);
  const brightness = createBrightness(s);
  await brightness.raise();
  await brightness.raise();
  await brightness.restore();
  assert.equal(s.state.value, 0.2);
  assert.deepEqual(s.state.log, ['get', 'set 1', 'set 0.2']);
});

test('restore without raise does nothing', async () => {
  const s = screen(0.2);
  const brightness = createBrightness(s);
  await brightness.restore();
  assert.deepEqual(s.state.log, []);
});

test('calls that are not awaited run in order (unmount right after mount)', async () => {
  const s = screen(0.4);
  const brightness = createBrightness(s);
  brightness.raise();
  await brightness.restore();
  assert.equal(s.state.value, 0.4);
  assert.deepEqual(s.state.log, ['get', 'set 1', 'set 0.4']);
});

test('not available (desktop browser): nothing is set', async () => {
  const s = screen(null);
  const brightness = createBrightness(s);
  await brightness.raise();
  await brightness.restore();
  assert.deepEqual(s.state.log, ['get']);
  assert.equal(brightness.raised, false);
});

test('a failure of the plugin does not throw', async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const brightness = createBrightness({
      get: async () => { throw new Error('no plugin'); },
      set: async () => {},
    });
    await brightness.raise();
    await brightness.restore();
    assert.equal(brightness.raised, false);
  } finally {
    console.warn = warn;
  }
});
