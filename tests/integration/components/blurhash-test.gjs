import { module, test } from 'qunit';
import { setupRenderingTest } from 'marco/tests/helpers';
import { render } from '@ember/test-helpers';
import Blurhash from 'marco/components/blurhash';

module('Integration | Component | blurhash', function (hooks) {
  setupRenderingTest(hooks);

  const HASH = 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH';

  const canvas = () => document.querySelector('.blurhash-canvas');

  async function renderWith(aspectRatio) {
    await render(
      <template>
        <Blurhash @hash={{HASH}} @aspectRatio={{aspectRatio}} />
      </template>
    );
    return canvas();
  }

  test('it decodes a landscape photo at a landscape aspect ratio', async function (assert) {
    const el = await renderWith(16 / 9);

    assert.strictEqual(el.width, 32, 'the long edge is 32px');
    assert.strictEqual(el.height, 18, 'the short edge follows the 16:9 ratio');
  });

  test('it decodes a portrait photo at a portrait aspect ratio', async function (assert) {
    const el = await renderWith(3 / 4);

    assert.strictEqual(el.height, 32, 'the long (vertical) edge is 32px');
    assert.strictEqual(el.width, 24, 'the short edge follows the 3:4 ratio');
  });

  test('it decodes a square photo as a square', async function (assert) {
    const el = await renderWith(1);

    assert.strictEqual(el.width, 32, 'the width matches the longest edge');
    assert.strictEqual(el.height, 32, 'the height matches the longest edge');
  });

  test('it falls back to 16:9 when the photo carries no dimensions', async function (assert) {
    const el = await renderWith(undefined);

    assert.strictEqual(el.width, 32, 'the fallback width is 32px');
    assert.strictEqual(el.height, 18, 'the fallback height is 18px');
  });

  test('it falls back to 16:9 for invalid dimensions', async function (assert) {
    for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const el = await renderWith(invalid);

      assert.strictEqual(el.width, 32, `width falls back for ${invalid}`);
      assert.strictEqual(el.height, 18, `height falls back for ${invalid}`);
    }
  });
});
