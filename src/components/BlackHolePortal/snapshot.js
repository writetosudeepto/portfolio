// Turns live page elements into canvases so WebGL can bend them.

const MAX_TEXTURE_SIDE = 1400;
// Room around an element for its shadow. Explosions glow much further out, and
// Bender's speech bubble hangs outside his box.
const glowPad = (el) => {
  if (el.classList.contains('supernova')) return 90;
  return el.querySelector('.bender-quip') ? 180 : 20;
};

// Encoding a large picture is slow, so keep each one until its size changes.
const encodedImages = new WeakMap();

function encodeImage(img) {
  const size = `${img.offsetWidth}x${img.offsetHeight}`;
  const kept = encodedImages.get(img);
  if (kept?.size === size) return kept.url;
  const url = drawImageElement(img, true).toDataURL();
  encodedImages.set(img, { size, url });
  return url;
}

// Copying every computed property is slow; these are the ones that show.
const STYLE_PROPS = [
  'display', 'position', 'top', 'right', 'bottom', 'left', 'z-index', 'box-sizing',
  'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'border-top', 'border-right', 'border-bottom', 'border-left',
  'border-top-left-radius', 'border-top-right-radius',
  'border-bottom-left-radius', 'border-bottom-right-radius',
  'background-color', 'background-image', 'background-size', 'background-position',
  'background-repeat', 'box-shadow', 'opacity', 'visibility', 'overflow', 'filter', 'transform',
  'transform-origin', 'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis',
  'justify-content', 'align-items', 'align-self', 'gap', 'grid-template-columns',
  'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
  'text-align', 'text-transform', 'text-shadow', 'text-decoration', 'white-space',
  'writing-mode', 'text-orientation', 'color', 'fill', 'stroke', 'stroke-width',
  'object-fit', 'list-style-type', 'clip-path',
];

const makeCanvas = (w, h) => {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  return canvas;
};

const pixelScale = (w, h) =>
  Math.min(window.devicePixelRatio || 1, 2, MAX_TEXTURE_SIDE / Math.max(w, h, 1));

// `plain` skips opacity and filters, for when the clone's own styles apply them.
function drawImageElement(img, plain = false) {
  const w = img.offsetWidth;
  const h = img.offsetHeight;
  const scale = pixelScale(w, h);
  const canvas = makeCanvas(w * scale, h * scale);
  const natW = img.naturalWidth || w;
  const natH = img.naturalHeight || h;
  const style = getComputedStyle(img);
  const contain = style.objectFit === 'contain';
  const fit = Math.min(canvas.width / natW, canvas.height / natH);
  const dw = contain ? natW * fit : canvas.width;
  const dh = contain ? natH * fit : canvas.height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  if (!plain) ctx.globalAlpha = Number(style.opacity);
  if (!plain && style.filter !== 'none') ctx.filter = style.filter;
  ctx.drawImage(img, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
  return canvas;
}

function cloneWithStyles(source) {
  const clone = source.cloneNode(false);
  if (source.nodeType !== Node.ELEMENT_NODE) return clone;

  const computed = getComputedStyle(source);
  if (computed.display === 'none') return document.createTextNode('');
  clone.removeAttribute('class');
  clone.removeAttribute('id');
  clone.setAttribute(
    'style',
    STYLE_PROPS.map((prop) => `${prop}:${computed.getPropertyValue(prop)}`).join(';')
  );
  if (source.tagName === 'IMG') {
    clone.removeAttribute('srcset');
    if (source.complete && source.naturalWidth) clone.src = encodeImage(source);
  }
  source.childNodes.forEach((child) => clone.appendChild(cloneWithStyles(child)));
  return clone;
}

async function drawHtmlElement(el, pad) {
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const fullW = w + pad * 2;
  const fullH = h + pad * 2;
  const scale = pixelScale(fullW, fullH);

  const clone = cloneWithStyles(el);
  Object.assign(clone.style, {
    position: 'relative', top: '0', left: '0', right: 'auto', bottom: 'auto',
    margin: '0', transform: 'none', width: `${w}px`, height: `${h}px`,
  });
  const frame = document.createElement('div');
  frame.setAttribute('style', `padding:${pad}px;box-sizing:border-box;width:${fullW}px;height:${fullH}px`);
  frame.appendChild(clone);

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fullW}" height="${fullH}">` +
    `<foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(frame)}</foreignObject></svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();

  const canvas = makeCanvas(fullW * scale, fullH * scale);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  ctx.getImageData(0, 0, 1, 1); // throws here, not in WebGL, if the browser taints it
  return canvas;
}

/** Resolves to `{ el, canvas, pad }`, or null if this element can't be drawn. */
export async function snapshotElement(el) {
  try {
    if (el.tagName === 'IMG') return { el, canvas: drawImageElement(el), pad: 0 };
    const pad = glowPad(el);
    return { el, canvas: await drawHtmlElement(el, pad), pad };
  } catch {
    return null;
  }
}

/**
 * Flattens the 3D scenes. WebGL canvases can only be read in the same frame
 * they were drawn, so call this from requestAnimationFrame while they run.
 */
export function snapshotSpace(layers) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const scale = pixelScale(w, h);
  const canvas = makeCanvas(w * scale, h * scale);
  const ctx = canvas.getContext('2d');
  try {
    layers.forEach((layer) => {
      const source = layer.querySelector('canvas');
      if (source) ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    });
    const probe = makeCanvas(48, 48);
    const probeCtx = probe.getContext('2d');
    probeCtx.drawImage(canvas, 0, 0, 48, 48);
    const { data } = probeCtx.getImageData(0, 0, 48, 48);
    return data.some((v, i) => i % 4 === 3 && v > 0) ? canvas : null;
  } catch {
    return null;
  }
}
