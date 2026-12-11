// Screen brightness of "My card": the maximum while the screen is shown, the earlier value at
// exit and when the app is paused. Pure apart from the `get` and `set` functions given by the
// caller (native.js); the calls run one after the other, and a failure never throws.

export const MAX_BRIGHTNESS = 1;

/**
 * @param {object} options
 * @param {() => Promise<number|null>} options.get  the current brightness, null when not known
 * @param {(value: number) => Promise<void>} options.set
 */
export function createBrightness({ get, set }) {
  let raised = false;
  let earlier = null;
  let queue = Promise.resolve();

  function run(step) {
    queue = queue.then(step).catch((error) => console.warn('brightness: failed', error));
    return queue;
  }

  return {
    /** Keeps the current value and goes to the maximum. A second call does nothing. */
    raise() {
      return run(async () => {
        if (raised) return;
        earlier = await get();
        if (earlier === null || earlier === undefined) return; // not available: nothing to restore
        await set(MAX_BRIGHTNESS);
        raised = true;
      });
    },

    /** Returns to the value kept by `raise`. Does nothing when the brightness is not raised. */
    restore() {
      return run(async () => {
        if (!raised) return;
        raised = false;
        await set(earlier);
      });
    },

    get raised() {
      return raised;
    },
  };
}
