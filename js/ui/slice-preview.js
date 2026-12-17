/**
 * Slice preview — dashed cut lines drawn over the image so the user can see
 * how a chosen layout (2/4/6/8, with optional swap) will split the picture
 * before committing to Edit or Export. Rendered as DOM lines inside
 * #canvasStage so they inherit the stage's zoom transform and are never
 * part of the exported pixels.
 */
import { $ } from '../lib/dom.js';
import { State } from '../core/state.js';
import { Engine } from '../core/engine.js';
import { bus } from '../core/bus.js';
import { gridForCount } from '../core/slicer.js';

let container = null;

export function initSlicePreview() {
  container = $('#slicePreview');
  // A newly opened image invalidates the current layout selection.
  bus.on('image:loaded', () => { State.export.sliceCount = null; hideSlicePreview(); });
}

/** Draw cut lines for `count` tiles; refits to the current canvas size. */
export function showSlicePreview(count, swap = false) {
  if (!container || !State.image || !count) return;
  const { cols, rows } = gridForCount(count, swap);
  const w = Engine.canvas.width, h = Engine.canvas.height;

  container.innerHTML = '';
  for (let c = 1; c < cols; c++) {
    const line = document.createElement('div');
    line.className = 'slice-line slice-line-v';
    line.style.left = (c * w / cols) + 'px';
    container.appendChild(line);
  }
  for (let r = 1; r < rows; r++) {
    const line = document.createElement('div');
    line.className = 'slice-line slice-line-h';
    line.style.top = (r * h / rows) + 'px';
    container.appendChild(line);
  }
  container.style.display = 'block';
}

export function hideSlicePreview() {
  if (container) { container.style.display = 'none'; container.innerHTML = ''; }
}

/** Re-draw the preview if a layout is currently selected (e.g. after Swap). */
export function refreshSlicePreview() {
  if (State.export.sliceCount) showSlicePreview(State.export.sliceCount, State.export.sliceSwap);
  else hideSlicePreview();
}
