'use strict';

/**
 * Shared Vehicle Image Resolver & Safe Fallback Renderer (UMD: Node + Browser).
 * Strict hierarchy: variantColor -> variant -> model -> placeholder (null).
 * Never picks another color's or another variant's image.
 */
(function (root) {
  function sanitizeUrl(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed || /[\s\0]/.test(trimmed)) return null;
    if (/^(https:\/\/|\/images\/|\/api\/v1\/files\/)/i.test(trimmed)) {
      return trimmed;
    }
    return null;
  }

  function ownImageUrlOf(record) {
    if (!record || typeof record !== 'object') return null;
    const directUrl = sanitizeUrl(record.imageUrl ?? record.image_url);
    const fileId = record.imageFileId ?? record.image_file_id;
    if (typeof fileId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(fileId.trim())) {
      return `/api/v1/files/${encodeURIComponent(fileId.trim())}/preview`;
    }
    return directUrl;
  }

  function resolveVehicleImage(opts = {}) {
    const candidates = [];
    const pushCandidate = (url, level) => {
      if (!url) return;
      if (!candidates.some((c) => c.url === url)) {
        candidates.push({ url, level });
      }
    };

    pushCandidate(ownImageUrlOf(opts.variantColor), 'variant_color');
    pushCandidate(ownImageUrlOf(opts.variant), 'variant');
    pushCandidate(ownImageUrlOf(opts.model), 'model');

    if (!candidates.length) {
      return { url: null, sourceLevel: 'none', fallbackUrls: [] };
    }
    return {
      url: candidates[0].url,
      sourceLevel: candidates[0].level,
      fallbackUrls: candidates.slice(1).map((c) => c.url),
    };
  }

  function inspectVehicleImageSource({ level, variantColor, variant, model } = {}) {
    const ownRecord = level === 'variant-color' ? variantColor : (level === 'variant' ? variant : model);
    const ownUrl = ownImageUrlOf(ownRecord);
    const resolved = level === 'model'
      ? resolveVehicleImage({ model })
      : level === 'variant'
        ? resolveVehicleImage({ variant, model })
        : resolveVehicleImage({ variantColor, variant, model });

    const hasOwn = Boolean(ownUrl);
    const isInherited = !hasOwn && Boolean(resolved.url);
    const inheritedFromLabel = !isInherited
      ? null
      : resolved.sourceLevel === 'variant'
        ? 'Kế thừa từ phiên bản'
        : resolved.sourceLevel === 'model'
          ? 'Kế thừa từ dòng xe'
          : null;

    return {
      url: resolved.url,
      ownUrl,
      hasOwn,
      isInherited,
      sourceLevel: resolved.sourceLevel,
      fallbackUrls: resolved.fallbackUrls,
      inheritedFromLabel,
    };
  }

  function escAttr(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  const DEFAULT_PLACEHOLDER_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 16H9m10 0h3v-3.15a1 1 0 0 0-.84-.99L16 11l-2.7-3.6a1 1 0 0 0-.8-.4H5.24a2 2 0 0 0-1.8 1.1l-.8 1.63A6 6 0 0 0 2 12.42V16h2"></path><circle cx="6.5" cy="16.5" r="2.5"></circle><circle cx="16.5" cy="16.5" r="2.5"></circle></svg>';

  function handleImgError(imgEl) {
    if (!imgEl) return;
    let queue = [];
    try {
      const raw = imgEl.getAttribute('data-fallbacks');
      if (raw) queue = JSON.parse(raw);
    } catch (_e) {
      queue = [];
    }
    const nextUrl = Array.isArray(queue) && queue.length ? queue.shift() : null;
    if (nextUrl) {
      imgEl.setAttribute('data-fallbacks', JSON.stringify(queue));
      imgEl.src = nextUrl;
      return;
    }
    imgEl.onerror = null;
    imgEl.removeAttribute('data-fallbacks');
    imgEl.style.display = 'none';
    const placeholder = imgEl.nextElementSibling;
    if (placeholder) placeholder.style.display = 'flex';
  }

  function renderVehicleImageHtml(resolvedOrUrl, altText, opts = {}) {
    const resolved = typeof resolvedOrUrl === 'string'
      ? { url: sanitizeUrl(resolvedOrUrl), fallbackUrls: [] }
      : (resolvedOrUrl && typeof resolvedOrUrl === 'object' ? resolvedOrUrl : { url: null, fallbackUrls: [] });

    const placeholderSvg = opts.placeholderSvg || DEFAULT_PLACEHOLDER_SVG;
    const alt = escAttr(altText || 'Xe Ford');
    const url = sanitizeUrl(resolved.url);
    const fallbacks = Array.isArray(resolved.fallbackUrls)
      ? resolved.fallbackUrls.map(sanitizeUrl).filter((u) => u && u !== url)
      : [];

    if (!url) {
      return `<div class="pmf-vehicle-placeholder" style="display: flex;" aria-hidden="true">${placeholderSvg}</div>`;
    }

    const fbAttr = fallbacks.length ? ` data-fallbacks="${escAttr(JSON.stringify(fallbacks))}"` : '';
    return `<img src="${escAttr(url)}" alt="${alt}" loading="lazy"${fbAttr} onerror="if(window.pmfVehicleImages){window.pmfVehicleImages.handleImgError(this);}else{this.onerror=null;this.style.display='none';if(this.nextElementSibling){this.nextElementSibling.style.display='flex';}}"><div class="pmf-vehicle-placeholder" style="display: none;" aria-hidden="true">${placeholderSvg}</div>`;
  }

  const api = {
    sanitizeUrl,
    ownImageUrlOf,
    resolveVehicleImage,
    inspectVehicleImageSource,
    handleImgError,
    renderVehicleImageHtml,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.pmfVehicleImages = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
