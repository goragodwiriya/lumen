/**
 * DocumentSet — the "Slice & Edit" session. Cutting an image into an equal
 * grid produces N independent documents (each its own base tile + full edit
 * state + history) that the user edits one at a time via the filmstrip, then
 * exports together as a .zip. Only ever one set is active at a time; when no
 * set is active Lumen behaves as the ordinary single-image editor.
 */
import { State, defaultAdjustments, defaultEnhance, defaultEffects, defaultBackground, defaultWatermark } from './state.js';
import { Engine } from './engine.js';
import { History } from './history.js';
import { bus } from './bus.js';
import { gridForCount } from './slicer.js';
import { toast } from '../ui/toast.js';
import { uid } from '../lib/utils.js';

const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const clone = (o) => JSON.parse(JSON.stringify(o));

/** Editable-state fields that make up one document (everything except the base image). */
function snapshotState() {
  return {
    adjustments: clone(State.adjustments),
    enhance: clone(State.enhance),
    effects: clone(State.effects),
    filter: State.filter,
    filterIntensity: State.filterIntensity,
    transform: clone(State.transform),
    crop: State.crop ? clone(State.crop) : null,
    cropAspect: State.cropAspect,
    overlays: clone(State.overlays),
    selectedOverlayId: State.selectedOverlayId,
    background: clone(State.background),
    watermark: clone(State.watermark),
    history: clone(State.history),
    historyIndex: State.historyIndex
  };
}

/** A pristine document state with a single baseline history entry. */
function freshState() {
  const base = {
    adjustments: defaultAdjustments(),
    enhance: defaultEnhance(),
    effects: defaultEffects(),
    filter: 'original',
    filterIntensity: 100,
    transform: { rotation: 0, flipH: false, flipV: false },
    crop: null,
    cropAspect: 'free',
    overlays: [],
    selectedOverlayId: null,
    background: defaultBackground(),
    watermark: defaultWatermark()
  };
  // Baseline history entry mirrors HistoryManager.snapshot()'s shape.
  const snap = {
    adjustments: clone(base.adjustments),
    enhance: clone(base.enhance),
    effects: clone(base.effects),
    filter: base.filter,
    filterIntensity: base.filterIntensity,
    transform: clone(base.transform),
    crop: null,
    cropAspect: base.cropAspect,
    overlays: [],
    background: clone(base.background),
    watermark: clone(base.watermark)
  };
  return { ...base, history: [{ label: 'Slice', state: snap }], historyIndex: 0 };
}

/** Load an image so it can back the working canvas (decodes a data URL into an <img>). */
function decodeImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = dataUrl;
  });
}

/** Composite the current main + overlay canvases into a small thumbnail data URL. */
function makeThumb() {
  const max = 140;
  const cw = Engine.canvas.width, ch = Engine.canvas.height;
  const scale = Math.min(max / cw, max / ch, 1);
  const t = document.createElement('canvas');
  t.width = Math.max(1, Math.round(cw * scale));
  t.height = Math.max(1, Math.round(ch * scale));
  const ctx = t.getContext('2d');
  ctx.drawImage(Engine.canvas, 0, 0, t.width, t.height);
  ctx.drawImage(Engine.overlay, 0, 0, t.width, t.height);
  return t.toDataURL('image/png');
}

class DocumentSetManager {
  constructor() {
    this.active = null;      // { items, activeIndex, name }
    this._switching = false; // suppress dirty-marking during programmatic loads
  }

  get items() { return this.active ? this.active.items : []; }
  get activeIndex() { return this.active ? this.active.activeIndex : -1; }
  get dirtyCount() { return this.items.filter(i => i.dirty).length; }
  get isActive() { return !!this.active; }

  /** Persist the on-screen edits back into the active document. */
  captureActive() {
    if (!this.active) return;
    const item = this.items[this.activeIndex];
    if (!item) return;
    // The base image can be replaced by baked ops (crop/resize), so re-capture it.
    item.image = State.image;
    item.w = State.originalWidth;
    item.h = State.originalHeight;
    item.name = State.imageName;
    item.state = snapshotState();
    item.thumbUrl = makeThumb();
  }

  /** Install a document as the working image + edit state. */
  _loadItem(item, { fit = true } = {}) {
    this._switching = true;
    State.image = item.image;
    State.imageName = item.name;
    State.imageType = item.type;
    State.imageSize = 0;
    State.originalWidth = item.w;
    State.originalHeight = item.h;
    Engine.setSize(item.w, item.h);

    const s = item.state;
    State.adjustments = clone(s.adjustments);
    State.enhance = clone(s.enhance);
    State.effects = clone(s.effects);
    State.filter = s.filter;
    State.filterIntensity = s.filterIntensity;
    State.transform = clone(s.transform);
    State.crop = s.crop ? clone(s.crop) : null;
    State.cropAspect = s.cropAspect;
    State.overlays = clone(s.overlays);
    State.selectedOverlayId = s.selectedOverlayId;
    State.background = clone(s.background);
    State.watermark = clone(s.watermark);
    State.history = clone(s.history);
    State.historyIndex = s.historyIndex;

    Engine.render();
    if (fit) Engine.fitToScreen();
    History.updateButtons();
    this._switching = false;
  }

  /** Cut the composited image into `count` tiles and open them as an editable set. */
  async sliceToEdit(count) {
    if (!State.image) { toast('No image to slice', 'error'); return; }
    if (this.active && !this.confirmDiscard()) return;

    const w = Engine.canvas.width, h = Engine.canvas.height;
    const { cols, rows } = gridForCount(count, State.export.sliceSwap);

    // Hide the selection outline so it isn't baked into the tiles.
    const selected = State.selectedOverlayId;
    if (selected) { State.selectedOverlayId = null; Engine.renderOverlays(); }

    const flat = document.createElement('canvas');
    flat.width = w; flat.height = h;
    const fctx = flat.getContext('2d');
    fctx.drawImage(Engine.canvas, 0, 0);
    fctx.drawImage(Engine.overlay, 0, 0);

    if (selected) { State.selectedOverlayId = selected; Engine.renderOverlays(); }

    const baseName = State.export.filename || State.imageName || 'lumen';
    const items = [];
    let n = 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x0 = Math.round(c * w / cols), x1 = Math.round((c + 1) * w / cols);
        const y0 = Math.round(r * h / rows), y1 = Math.round((r + 1) * h / rows);
        const tile = document.createElement('canvas');
        tile.width = x1 - x0;
        tile.height = y1 - y0;
        tile.getContext('2d').drawImage(flat, x0, y0, tile.width, tile.height, 0, 0, tile.width, tile.height);
        const dataUrl = tile.toDataURL('image/png');
        const img = await decodeImage(dataUrl);
        items.push({
          id: uid(),
          name: `${baseName}-${n++}`,
          type: 'png',
          image: img,
          w: tile.width,
          h: tile.height,
          thumbUrl: dataUrl,
          dirty: false,
          state: freshState()
        });
      }
    }

    this.active = { items, activeIndex: -1, name: baseName, cols, rows };
    this.switchTo(0);
    bus.emit('docs:changed');
    toast(`Sliced into ${count} editable images (${cols}×${rows})`, 'success');
  }

  /** Save the current document and bring another one on-screen. */
  switchTo(index) {
    if (!this.active) return;
    if (index < 0 || index >= this.items.length) return;
    if (index === this.activeIndex) return;
    this.captureActive();
    this.active.activeIndex = index;
    this._loadItem(this.items[index]);
    bus.emit('doc:switched');
    bus.emit('docs:changed');
  }

  /** Flag the active document as edited — called on any history change during a session. */
  markActiveDirty() {
    if (!this.active || this._switching) return;
    const item = this.items[this.activeIndex];
    if (!item) return;
    // historyIndex 0 is the untouched baseline; anything past it is a real edit.
    item.dirty = State.historyIndex > 0;
    bus.emit('docs:changed');
  }

  /** Render every document and bundle the results into a single .zip download. */
  async exportAll() {
    if (!this.active) return;
    this.captureActive();
    const savedIndex = this.activeIndex;
    const fmt = MIME[State.export.format] ? State.export.format : 'png';
    const quality = State.export.quality / 100;

    const zip = new JSZip();
    for (const item of this.items) {
      this._loadItem(item, { fit: false });
      State.selectedOverlayId = null;
      Engine.renderOverlays();

      const out = document.createElement('canvas');
      out.width = Engine.canvas.width;
      out.height = Engine.canvas.height;
      const octx = out.getContext('2d');
      octx.drawImage(Engine.canvas, 0, 0);
      octx.drawImage(Engine.overlay, 0, 0);
      const blob = await new Promise(res => out.toBlob(res, MIME[fmt], quality));
      if (blob) zip.file(`${item.name}.${fmt}`, blob);
    }

    // Everything is now saved to disk — nothing is unsaved.
    this.items.forEach(i => { i.dirty = false; });
    // Restore the document the user was on.
    this.active.activeIndex = -1;
    this._loadItem(this.items[savedIndex]);
    this.active.activeIndex = savedIndex;

    const zipBlob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${this.active.name}-slices-${this.items.length}.zip`;
    a.click();
    URL.revokeObjectURL(url);
    bus.emit('docs:changed');
    toast(`Exported ${this.items.length} slices`, 'success');
  }

  /** Confirm before throwing away unsaved edits. Returns true when it's safe to proceed. */
  confirmDiscard() {
    if (this.dirtyCount === 0) return true;
    return window.confirm(
      `You have ${this.dirtyCount} sliced image(s) with unsaved edits that haven't been exported. Discard them?`
    );
  }

  /** Leave the slice-editing session, keeping the active tile as the working image. */
  close({ force = false } = {}) {
    if (!this.active) return true;
    if (!force && !this.confirmDiscard()) return false;
    this.captureActive();
    const item = this.items[this.activeIndex];
    this.active = null;
    // Keep the currently-shown tile as an ordinary single image.
    if (item) {
      State.imageName = item.name;
      State.imageType = 'png';
    }
    bus.emit('docs:closed');
    return true;
  }
}

export const DocumentSet = new DocumentSetManager();

// A history change while a set is active means the current document was edited.
bus.on('history:changed', () => DocumentSet.markActiveDirty());

// Warn before the tab is closed with unexported edits.
window.addEventListener('beforeunload', (e) => {
  if (DocumentSet.isActive && DocumentSet.dirtyCount > 0) {
    e.preventDefault();
    e.returnValue = '';
  }
});
