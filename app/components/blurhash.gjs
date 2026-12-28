import Component from '@glimmer/component';
import { modifier } from 'ember-modifier';
import { decode } from 'blurhash';

// Longest edge of the decoded canvas, in pixels. BlurHash 4x3 only encodes 12
// low-frequency components, so 32px is plenty once the browser scales it up.
const RESOLUTION = 32;

// Used when a photo carries no usable dimensions. Matches the historical
// 16:9 default so untagged photos keep their previous look.
const DEFAULT_ASPECT_RATIO = 16 / 9;

// Decode dimensions for `aspectRatio`, keeping the longest edge at RESOLUTION.
// The canvas is stretched to fill its box by CSS, so it has to be decoded at
// the photo's own shape: a portrait photo decoded as 16:9 renders as a
// landscape smudge while the real image loads.
function dimensionsFor(aspectRatio) {
  const ratio =
    Number.isFinite(aspectRatio) && aspectRatio > 0
      ? aspectRatio
      : DEFAULT_ASPECT_RATIO;

  if (ratio >= 1) {
    return {
      width: RESOLUTION,
      height: Math.max(1, Math.round(RESOLUTION / ratio)),
    };
  }

  return {
    width: Math.max(1, Math.round(RESOLUTION * ratio)),
    height: RESOLUTION,
  };
}

export default class Blurhash extends Component {
  renderBlurhash = modifier((canvas, [hash, aspectRatio]) => {
    if (!hash || !canvas) return;

    const { width, height } = dimensionsFor(aspectRatio);

    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    try {
      const pixels = decode(hash, width, height);
      const imageData = ctx.createImageData(width, height);
      imageData.data.set(pixels);
      ctx.putImageData(imageData, 0, 0);
    } catch (e) {
      console.warn('Failed to decode blurhash:', e.message || e);
    }
  });

  <template>
    <canvas
      class="blurhash-canvas"
      ...attributes
      {{this.renderBlurhash @hash @aspectRatio}}
    ></canvas>
  </template>
}
