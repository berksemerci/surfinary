// These functions run in the page's isolated world when the user opens a tool.
export function findPageImages() {
  return [...new Set(Array.from(document.images, image => image.currentSrc || image.src)
    .filter(src => /^https?:\/\//i.test(src) && src.length <= 8192))].slice(0, 100);
}

export function inspectDesign(selector) {
  const colors = new Map();
  const fonts = new Map();
  const add = (map, value) => { if (value) map.set(value, (map.get(value) ?? 0) + 1); };
  const nodes = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_ELEMENT);
  for (let i = 0, node = nodes.currentNode; node && i < 650; i++, node = nodes.nextNode()) {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || !node.getClientRects().length) continue;
    if (style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.backgroundColor !== 'transparent') add(colors, style.backgroundColor);
    if (!Array.from(node.childNodes).some(child => child.nodeType === Node.TEXT_NODE && child.textContent.trim())) continue;
    add(colors, style.color);
    add(fonts, `${style.fontFamily} · ${style.fontSize} / ${style.fontWeight}`);
  }
  const common = map => [...map].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([value]) => value);
  let readableSheets = 0;
  let rules = 0;
  for (const sheet of [...document.styleSheets].slice(0, 100)) {
    try { rules += sheet.cssRules.length; readableSheets++; } catch { /* Cross-origin CSS can be opaque. */ }
  }
  let properties = [];
  let selection = '';
  if (selector) {
    try {
      const element = document.querySelector(selector);
      if (element) {
        const style = getComputedStyle(element);
        properties = ['display', 'position', 'color', 'background-color', 'font-family', 'font-size', 'margin',
          'padding', 'border-radius', 'width', 'height'].map(name => [name, style.getPropertyValue(name)]);
        selection = element.localName;
      } else selection = 'missing';
    } catch { selection = 'invalid'; }
  }
  return { colors: common(colors), fonts: common(fonts), rules, readableSheets, totalSheets: document.styleSheets.length, properties, selection };
}

export function applyVideoSettings(rate, volume) {
  const videos = document.querySelectorAll('video');
  for (const video of videos) {
    video.playbackRate = rate;
    video.volume = volume;
    video.muted = volume === 0;
  }
  return videos.length;
}

export function pagePosition(x, y) {
  if (x !== undefined) window.scrollTo({ left: x, top: y, behavior: 'instant' });
  const read = () => ({
    x: window.scrollX, y: window.scrollY, width: window.innerWidth, height: window.innerHeight,
    pageWidth: Math.max(document.scrollingElement?.scrollWidth ?? 0, window.innerWidth),
    pageHeight: Math.max(document.scrollingElement?.scrollHeight ?? 0, window.innerHeight)
  });
  return x === undefined ? read() : new Promise(resolve => setTimeout(() => resolve(read()), 120));
}

export async function snapshotPage() {
  const clone = document.documentElement.cloneNode(true);
  if (clone.innerHTML.length > 5_000_000) throw new Error('Sayfa HTML arşivi için çok büyük.');
  let styles = '';
  for (const sheet of [...document.styleSheets].slice(0, 150)) {
    if (sheet.disabled) continue;
    try {
      const text = [...sheet.cssRules].map(rule => rule.cssText).join('\n');
      if (styles.length + text.length > 2_000_000) continue;
      const media = sheet.media.mediaText;
      styles += media && media !== 'all' ? `\n@media ${media} {\n${text}\n}` : `\n${text}`;
    } catch { /* The browser can restrict access to cross-origin stylesheets. */ }
  }

  const imageNodes = Array.from(clone.querySelectorAll('img'));
  const originalImages = Array.from(document.querySelectorAll('img'));
  const jobs = new Map();
  for (const [index, image] of imageNodes.entries()) {
    const source = originalImages[index]?.currentSrc || originalImages[index]?.src || '';
    image.removeAttribute('src');
    image.removeAttribute('srcset');
    image.removeAttribute('loading');
    if (/^data:image\//i.test(source) && source.length <= 750_000) image.setAttribute('src', source);
    else if (/^https?:\/\//i.test(source) && (jobs.has(source) || jobs.size < 80)) {
      if (!jobs.has(source)) jobs.set(source, []);
      jobs.get(source).push(image);
    }
  }
  const entries = jobs.entries();
  let imageBudget = 9_000_000;
  const deadline = AbortSignal.timeout(15000);
  async function embedImages() {
    for (const [url, images] of entries) {
      if (imageBudget <= 0 || deadline.aborted) return;
      try {
        const response = await fetch(url, { credentials: 'same-origin', signal: AbortSignal.any([deadline, AbortSignal.timeout(5000)]) });
        if (!response.ok || !response.headers.get('Content-Type')?.startsWith('image/') || !response.body) continue;
        const reader = response.body.getReader();
        const chunks = [];
        let size = 0;
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.length;
            if (size > 750_000) break;
            chunks.push(value);
          }
        } finally { await reader.cancel().catch(() => {}); }
        const cost = Math.ceil(size * 4 / 3) * images.length;
        if (size > 750_000 || cost > imageBudget) continue;
        imageBudget -= cost;
        const blob = new Blob(chunks, { type: response.headers.get('Content-Type') });
        const source = await new Promise((resolve, reject) => {
          const file = new FileReader();
          file.onload = () => resolve(file.result);
          file.onerror = () => reject(file.error);
          file.readAsDataURL(blob);
        });
        for (const image of images) image.setAttribute('src', source);
      } catch { /* Leave the alternative text if the asset cannot be embedded. */ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(jobs.size, 6) }, embedImages));

  for (const node of clone.querySelectorAll('script, noscript, iframe, frame, object, embed, link, base, meta[http-equiv], style, video, audio, source, track, template, input, textarea, select, button, foreignObject')) node.remove();
  for (const node of clone.querySelectorAll('*')) {
    for (const attr of [...node.attributes]) {
      if (/^on/i.test(attr.name) || ['srcdoc', 'action', 'formaction', 'ping', 'contenteditable', 'autofocus'].includes(attr.name)) node.removeAttribute(attr.name);
    }
    if (node.tagName !== 'A' || !node.hasAttribute('href')) continue;
    try {
      const link = new URL(node.getAttribute('href'), document.baseURI);
      if (!['http:', 'https:'].includes(link.protocol)) throw new Error();
      node.setAttribute('href', link.href);
      node.setAttribute('rel', 'noreferrer noopener');
    } catch { node.removeAttribute('href'); }
  }
  const head = clone.querySelector('head');
  const meta = document.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  meta.content = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'";
  const charset = document.createElement('meta');
  charset.setAttribute('charset', 'utf-8');
  const css = document.createElement('style');
  css.textContent = styles.replace(/<\//g, '<\\/');
  head.prepend(charset, meta);
  head.append(css);
  const html = `<!doctype html>\n${clone.outerHTML}`;
  if (html.length > 18_000_000) throw new Error('Oluşturulan HTML arşivi çok büyük.');
  return html;
}

export function cleanTrackingUrl(value) {
  const url = new URL(value);
  const trackers = /^(utm_[\w-]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|ttclid|twclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|yclid)$/i;
  const query = url.search.slice(1);
  if (!query) return { url: url.href, removed: 0 };
  const fields = query.split('&');
  const kept = fields.filter(field => {
    const key = field.split('=', 1)[0];
    try { return !trackers.test(decodeURIComponent(key.replaceAll('+', ' '))); }
    catch { return true; }
  });
  const removed = fields.length - kept.length;
  if (removed) url.search = kept.join('&');
  return { url: url.href, removed };
}
