/**
 * The one fake CanvasRenderingContext2D for renderer tests (Node has no
 * canvas). It covers every 2D call the placeholder atlas makes; when atlas
 * drawing starts using a new canvas method, add it here once instead of in
 * each test file's DOM stub.
 */
export function makeFake2dContext(): Record<string, unknown> {
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    imageSmoothingEnabled: false,
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    fill: () => {},
    stroke: () => {},
    fillRect: () => {},
  };
}
