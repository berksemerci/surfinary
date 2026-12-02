import { httpUrl, safeFilename } from './media.js';
import { applyVideoSettings, cleanTrackingUrl, findPageImages, inspectDesign, pagePosition, snapshotPage } from './page-tools.js';

const sessionKey = 'savedSessions';
const darkModes = new Map([['night', ['#191a1d', '#292b30', '#f2f0e9', '#a9ccff']], ['soft', ['#27211d', '#382f29', '#f5e8d9', '#ffd296']]]);
const themeKey = host => `theme:${host}`;

function execute(tabId, func, args = [], documentIds) {
  return chrome.scripting.executeScript({ target: { tabId, ...(documentIds && { documentIds }) }, func, args });
}

async function onPage(tab, func, args) {
  if (!httpUrl(tab.url)) throw new Error('Bu araç için bir web sayfası açın.');
  const frame = await chrome.webNavigation.getFrame({ tabId: tab.id, frameId: 0 });
  if (!frame?.documentId || frame.url !== tab.url) throw new Error('Sayfa değişti. Tekrar deneyin.');
  const [result] = await execute(tab.id, func, args, [frame.documentId]);
  if (result?.result === undefined) throw new Error('Sayfadan bilgi alınamadı.');
  return result.result;
}

async function ensureActive(tab) {
  const current = await chrome.tabs.get(tab.id);
  if (!current.active || current.url !== tab.url || current.windowId !== tab.windowId) {
    throw new Error('Sekme değişti. Ekran görüntüsünü yeniden alın.');
  }
}

function label(tab, prefix) {
  const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '-');
  return `${prefix} - ${stamp} - ${httpUrl(tab.url)?.hostname || 'Sekme'}`;
}

async function downloadBlob(blob, filename) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  await chrome.downloads.download({ url: `data:${blob.type};base64,${btoa(binary)}`, filename, saveAs: true });
}

export async function fullScreenshot(tab) {
  await ensureActive(tab);
  if (!httpUrl(tab.url)) throw new Error('Tam sayfa görüntüsü için bir web sayfası açın.');
  const frame = await chrome.webNavigation.getFrame({ tabId: tab.id, frameId: 0 });
  if (!frame?.documentId || frame.url !== tab.url) throw new Error('Sayfa değişti. Tekrar deneyin.');
  const position = async (...args) => (await execute(tab.id, pagePosition, args, [frame.documentId]))[0].result;
  const initial = await position();
  const { width, height, pageWidth, pageHeight } = initial;
  if (pageWidth * pageHeight > 24_000_000 || Math.ceil(pageWidth / width) * Math.ceil(pageHeight / height) > 45) {
    throw new Error('Bu sayfa tek bir ekran görüntüsüne sığmayacak kadar büyük.');
  }
  let canvas, context, scaleX, scaleY;
  try {
    for (let y = 0; y < pageHeight; y += height) {
      for (let x = 0; x < pageWidth; x += width) {
        await ensureActive(tab);
        const current = await position(x, y);
        if (current.width !== width || current.height !== height || current.pageHeight < pageHeight || current.pageWidth < pageWidth) {
          throw new Error('Sayfa boyutu değişti. Ekran görüntüsünü yeniden alın.');
        }
        const tileWidth = Math.min(width, pageWidth - x);
        const tileHeight = Math.min(height, pageHeight - y);
        if (x < current.x - 1 || y < current.y - 1 || x + tileWidth > current.x + width + 1 || y + tileHeight > current.y + height + 1) {
          throw new Error('Bu sayfanın kaydırma düzeni tam sayfa yakalamaya uygun değil.');
        }
        await ensureActive(tab);
        const data = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
        await ensureActive(tab);
        const image = await createImageBitmap(await (await fetch(data)).blob());
        try {
          if (!canvas) {
            scaleX = image.width / width;
            scaleY = image.height / height;
            const w = Math.round(pageWidth * scaleX), h = Math.round(pageHeight * scaleY);
            if (w * h > 24_000_000 || w > 16384 || h > 16384) throw new Error('Tam sayfa görüntüsü piksel sınırını aşıyor.');
            canvas = new OffscreenCanvas(w, h);
            context = canvas.getContext('2d');
          }
          const outputX = Math.round(x * scaleX), outputY = Math.round(y * scaleY);
          const w = Math.round((x + tileWidth) * scaleX) - outputX;
          const h = Math.round((y + tileHeight) * scaleY) - outputY;
          context.drawImage(image, Math.max(0, Math.round((x - current.x) * scaleX)),
            Math.max(0, Math.round((y - current.y) * scaleY)), w, h, outputX, outputY, w, h);
        } finally { image.close(); }
        if (x + width < pageWidth || y + height < pageHeight) await new Promise(resolve => setTimeout(resolve, 540));
      }
    }
  } finally { await position(initial.x, initial.y).catch(() => {}); }
  await downloadBlob(await canvas.convertToBlob({ type: 'image/png' }), safeFilename(label(tab, 'Surfinary Tam Sayfa'), 'png'));
}

function themeCss(colors) {
  const [background, surface, text, link] = colors;
  return `:root { color-scheme: dark !important; }
    html, body, main, article, section, header, footer, nav, aside { background-color: ${background} !important; color: ${text} !important; }
    div, table, td, th { background-color: transparent !important; }
    div, span, p, li, h1, h2, h3, h4, label, code, pre, td, th { color: ${text} !important; }
    input, button, textarea, select, dialog, pre { background-color: ${surface} !important; color: ${text} !important; }
    a:any-link, a:any-link span { color: ${link} !important; }`;
}

export async function syncTheme(tabId, documentId, host, mode) {
  const target = { tabId, documentIds: [documentId] };
  if (mode === undefined) {
    mode = (await chrome.storage.local.get(themeKey(host)))[themeKey(host)] ?? 'off';
  } else {
    const sheets = [...darkModes.values()].map(themeCss);
    await Promise.all(sheets.map(css => chrome.scripting.removeCSS({ target, css, origin: 'USER' })));
  }
  if (darkModes.has(mode)) await chrome.scripting.insertCSS({ target, css: themeCss(darkModes.get(mode)), origin: 'USER' });
}

async function sessions(type, tab, message) {
  if (tab.incognito) throw new Error('Gizli pencere oturumları kaydedilmez.');
  const saved = (await chrome.storage.local.get(sessionKey))[sessionKey] ?? [];
  if (type === 'session-list') return saved.map(({ id, name, tabs }) => ({ id, name, tabs: tabs.map(tab => tab.title || tab.url) }));
  if (type === 'session-save') {
    const current = await chrome.tabs.query({ windowId: tab.windowId });
    const tabs = current.filter(item => !item.incognito && item.url?.length <= 8192 && httpUrl(item.url));
    if (!tabs.length) throw new Error('Kaydedilebilen açık web sekmesi bulunamadı.');
    if (tabs.length > 150 || saved.length >= 30) throw new Error('Oturum sınırı 30 kayıt ve kayıt başına 150 sekme.');
    const name = String(message.name ?? '').trim().slice(0, 80) || new Date().toLocaleString('tr-TR');
    const record = { id: crypto.randomUUID(), name, tabs: tabs.map(item => ({ url: item.url, pinned: item.pinned, title: item.title?.slice(0, 180) })) };
    await chrome.storage.local.set({ [sessionKey]: [record, ...saved] });
    return { count: tabs.length };
  }
  const record = saved.find(item => item.id === message.id);
  if (!record) throw new Error('Kayıtlı oturum bulunamadı.');
  if (type === 'session-delete') return chrome.storage.local.set({ [sessionKey]: saved.filter(item => item !== record) });
  const requested = message.index === undefined ? record.tabs : [record.tabs[message.index]].filter(Boolean);
  let count = 0;
  for (const { url, pinned } of requested) {
    if (!httpUrl(url)) continue;
    try { await chrome.tabs.create({ windowId: tab.windowId, url, pinned, active: false }); count++; } catch { /* Report partial results. */ }
  }
  return { count, total: requested.length };
}

export async function runBrowserTool(type, tab, message) {
  switch (type) {
    case 'clean-link':
      if (!httpUrl(tab.url)) throw new Error('Temizlemek için bir web bağlantısı açın.');
      return cleanTrackingUrl(tab.url);
    case 'design-inspect': return onPage(tab, inspectDesign, [String(message.selector ?? '').trim().slice(0, 400)]);
    case 'find-images': return onPage(tab, findPageImages);
    case 'download-images': {
      const available = new Set(await onPage(tab, findPageImages));
      const chosen = Array.isArray(message.urls) ? [...new Set(message.urls)].slice(0, 100).filter(url => available.has(url)) : [];
      if (!chosen.length) throw new Error('İndirmek için sayfadaki görselleri seçin.');
      let count = 0;
      for (const url of chosen) {
        const path = new URL(url).pathname;
        const name = path.split('/').pop().match(/^(.*)\.(avif|bmp|gif|jpe?g|png|svg|webp|ico)$/i);
        const filename = name ? `Surfinary/${safeFilename(name[1], name[2].toLowerCase())}` : undefined;
        try { await chrome.downloads.download({ url, ...(filename && { filename }), conflictAction: 'uniquify' }); count++; } catch { /* Report partial results. */ }
      }
      return { count, total: chosen.length };
    }
    case 'archive-page': {
      const html = await onPage(tab, snapshotPage);
      return downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), safeFilename(label(tab, 'Surfinary Arşiv'), 'html'));
    }
    case 'tune-video': {
      const { rate, volume } = message;
      if (!Number.isFinite(rate) || rate < 0.25 || rate > 4 || !Number.isFinite(volume) || volume < 0 || volume > 1) {
        throw new Error('Geçersiz ses veya oynatma hızı.');
      }
      if (!httpUrl(tab.url)) throw new Error('Bir video sayfası açın.');
      const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
      const results = await Promise.allSettled(frames.filter(frame => frame.documentId && httpUrl(frame.url))
        .map(frame => execute(tab.id, applyVideoSettings, [rate, volume], [frame.documentId])));
      return { count: results.reduce((count, result) => count + (result.status === 'fulfilled' ? result.value[0]?.result ?? 0 : 0), 0) };
    }
    case 'theme-get': {
      const host = httpUrl(tab.url)?.hostname;
      return host ? { mode: (await chrome.storage.local.get(themeKey(host)))[themeKey(host)] ?? 'off' } : { mode: 'off', unsupported: true };
    }
    case 'theme-set': {
      const host = httpUrl(tab.url)?.hostname;
      const frame = await chrome.webNavigation.getFrame({ tabId: tab.id, frameId: 0 });
      if (!host || !frame?.documentId || frame.url !== tab.url) throw new Error('Önce bir web sayfası açın.');
      if (message.mode !== 'off' && !darkModes.has(message.mode)) throw new Error('Geçersiz görünüm.');
      await syncTheme(tab.id, frame.documentId, host, message.mode);
      if (message.mode === 'off') await chrome.storage.local.remove(themeKey(host));
      else await chrome.storage.local.set({ [themeKey(host)]: message.mode });
      return { mode: message.mode };
    }
    default: return sessions(type, tab, message);
  }
}
