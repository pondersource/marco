/**
 * Finds the map coordinate at a pixel from the view alone, so it also works
 * before the map has drawn its first frame.
 *
 * @param {object} view An OpenLayers view with a center and a resolution
 * @param {number[]} size Width and height of the map in pixels
 * @param {number[]} pixel Position from the top left of the map
 * @returns {number[]} Map coordinate
 */
export function coordinateFromView(view, size, pixel) {
  const [centerX, centerY] = view.getCenter();
  const resolution = view.getResolution();
  const rotation = view.getRotation();

  const x = (pixel[0] - size[0] / 2) * resolution;
  const y = (size[1] / 2 - pixel[1]) * resolution;

  return [
    centerX + x * Math.cos(rotation) - y * Math.sin(rotation),
    centerY + x * Math.sin(rotation) + y * Math.cos(rotation),
  ];
}
