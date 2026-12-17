/**
 * Slice filmstrip — the always-visible strip shown during a "Slice & Edit"
 * session. Lists every tile as a thumbnail (click to edit), shows how many
 * are unsaved, and exposes Export All / Exit. Driven by DocumentSet events.
 */
import { $ } from '../lib/dom.js';
import { bus } from '../core/bus.js';
import { DocumentSet } from '../core/documents.js';

function render() {
  const el = $('#sliceFilmstrip');
  if (!el) return;

  if (!DocumentSet.isActive) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }

  const items = DocumentSet.items;
  const active = DocumentSet.activeIndex;
  const dirty = DocumentSet.dirtyCount;

  const thumbs = items.map((it, i) => `
    <div class="slice-thumb ${i === active ? 'active' : ''}" data-doc="${i}" title="${it.name}">
      <img src="${it.thumbUrl}" alt="">
      <span class="slice-thumb-num">${i + 1}</span>
      ${it.dirty ? '<span class="slice-thumb-dot" title="Unsaved edits"></span>' : ''}
    </div>
  `).join('');

  el.innerHTML = `
    <div class="slice-filmstrip-head">
      <span>Editing slice <strong>${active + 1}</strong> / ${items.length}</span>
      ${dirty > 0 ? `<span class="slice-filmstrip-dirty">${dirty} unsaved</span>` : '<span>all saved</span>'}
      <span class="slice-filmstrip-spacer"></span>
      <button class="primary" data-doc-action="export-all">Export All</button>
      <button data-doc-action="exit">Exit</button>
    </div>
    <div class="slice-filmstrip-thumbs">${thumbs}</div>
  `;
  el.classList.remove('hidden');

  el.querySelectorAll('[data-doc]').forEach(t => {
    t.onclick = () => DocumentSet.switchTo(parseInt(t.dataset.doc));
  });
  el.querySelector('[data-doc-action="export-all"]').onclick = () => DocumentSet.exportAll();
  el.querySelector('[data-doc-action="exit"]').onclick = () => DocumentSet.close();
}

export function initFilmstrip() {
  bus.on('docs:changed', render);
  bus.on('docs:closed', render);
  render();
}
