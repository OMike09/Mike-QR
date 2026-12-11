'use strict';
window.ProductPhoto = Object.freeze({
  apply(img, framing) {
    const f = framing || {};
    const fit = ['cover', 'contain'].includes(f.fit) ? f.fit : 'auto';
    const pos = (n, fallback) => n == null || !Number.isFinite(Number(n)) ? fallback : Math.max(0, Math.min(100, Number(n)));
    img.classList.add('product-photo-image');
    img.style.objectFit = fit === 'auto' ? '' : fit;
    img.style.objectPosition = framing ? `${pos(f.x,50)}% ${pos(f.y,45)}%` : '';
    img.onload = () => { img.dataset.orientation = img.naturalHeight > img.naturalWidth ? 'portrait' : 'landscape'; };
    if (img.complete && img.naturalWidth) img.onload();
  },
});
