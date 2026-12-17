/**
 * Drag & drop and paste-to-open.
 */
import { $ } from '../lib/dom.js';
import { Loader } from '../core/loader.js';
import { handleImagePaste } from './paste.js';

export function initDragDrop() {
  const overlay = $('#dropOverlay');
  const hasFiles = (e) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');

  // Listen at the window level so a file dropped anywhere over the app opens
  // in the editor — and, crucially, so the browser never navigates away to
  // display the raw image when a drop lands outside the canvas.
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    overlay.classList.add('active');
  });
  window.addEventListener('dragleave', (e) => {
    // relatedTarget is null only when the pointer actually leaves the window.
    if (e.relatedTarget === null) overlay.classList.remove('active');
  });
  window.addEventListener('drop', (e) => {
    // On drop the file list is readable directly; don't rely on `types`.
    const images = e.dataTransfer
      ? Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('image/'))
      : [];
    if (!images.length) return;
    e.preventDefault();
    overlay.classList.remove('active');
    images.forEach(f => Loader.loadFile(f));
  });
}

export function initPaste() {
  document.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob) {
          const file = new File([blob], 'pasted.png', { type: blob.type });
          handleImagePaste(file);
        }
      }
    }
  });
}
