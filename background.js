import { httpUrl, identifyMedia, mediaTitle, safeFilename } from './media.js';
import { cosmeticCss } from './cosmetic.js';
import { collectPageSignals, collectRuntimeSignals, identifyHeaders, identifyTechnologies } from './technology.js';
import { fullScreenshot, runBrowserTool, syncTheme } from './browser-tools.js';

const browserTools = new Set(['clean-link', 'design-inspect', 'find-images', 'download-images', 'archive-page',
  'tune-video', 'theme-get', 'theme-set', 'session-list', 'session-save', 'session-restore', 'session-delete']);

const dnr = chrome.declarativeNetRequest;
const session = chrome.storage.session;
const ruleset = 'protection';
const exceptionRule = 10000;
const queues = new Map();
const mediaKey = tabId => `media:${tabId}`;
const jobKey = tabId => `hls:${tabId}`;
const headersKey = tabId => `technology:${tabId}`;
let protection;

function inOrder(key, operation) {
  const next = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(operation);
  queues.set(key, next);
  const release = () => { if (queues.get(key) === next) queues.delete(key); };
  next.then(release, release);
  return next;
}

function report(error) {
  console.warn('Surfinary:', error.message);
}

async function readProtection() {
  protection ??= Promise.all([dnr.getEnabledRulesets(), dnr.getDynamicRules()])
    .then(([enabledRules, dynamicRules]) => ({
      enabled: enabledRules.includes(ruleset),
      exceptions: dynamicRules.find(rule => rule.id === exceptionRule)?.condition.requestDomains ?? []
    })).catch(error => {
      protection = undefined;
      throw error;
    });
  return protection;
}

async function updateProtection(type, host) {
  return inOrder('protection', async () => {
    const config = await readProtection();
    if (type === 'toggle-global') {
      await dnr.updateEnabledRulesets(config.enabled
        ? { disableRulesetIds: [ruleset] } : { enableRulesetIds: [ruleset] });
    } else {
      const parent = matchingException(host, config.exceptions);
      const domains = parent ? config.exceptions.filter(domain => domain !== parent) : [...config.exceptions, host];
      await dnr.updateDynamicRules({
        removeRuleIds: [exceptionRule],
        addRules: domains.length ? [
          { id: exceptionRule, priority: 100, action: { type: 'allowAllRequests' },
            condition: { requestDomains: domains, resourceTypes: ['main_frame'] } }
        ] : []
      });
    }
    protection = undefined;
    await readProtection();
  });
}

function matchingException(host, domains) {
  return domains.find(domain => domain === host || host.endsWith(`.${domain}`));
}

async function getMedia(tabId) {
  const key = mediaKey(tabId);
  return (await session.get(key))[key] ?? { since: 0, items: [] };
}

async function setBadge(tabId, count) {
  await chrome.action.setBadgeText({ tabId, text: count ? String(count) : '' }).catch(() => {});
}

chrome.runtime.onInstalled.addListener(() => {
  Promise.all([
    chrome.action.setBadgeBackgroundColor({ color: '#F9D976' }),
    chrome.action.setBadgeTextColor({ color: '#6B4F3A' })
  ]).catch(report);
});

function remember(tabId, sources, timestamp, title) {
  return inOrder(mediaKey(tabId), async () => {
    const state = await getMedia(tabId);
    if (timestamp < state.since) return;
    let updated = false;
    for (const source of sources) {
      const existing = state.items.find(item => item.url === source.url);
      if (existing) {
        if (!existing.title && title) {
          existing.title = title;
          updated = true;
        }
        continue;
      }
      state.items.unshift({ ...source, id: crypto.randomUUID(), title });
      updated = true;
    }
    if (!updated) return;
    state.items = state.items.slice(0, 30);
    await session.set({ [mediaKey(tabId)]: state });
    await setBadge(tabId, state.items.length);
  });
}

function clearMedia({ tabId, frameId, timeStamp, documentLifecycle }) {
  if (frameId !== 0 || documentLifecycle !== 'active') return;
  inOrder(mediaKey(tabId), async () => {
    await session.set({ [mediaKey(tabId)]: { since: timeStamp, items: [] } });
    await setBadge(tabId, 0);
  }).catch(report);
}

chrome.webNavigation.onCommitted.addListener(clearMedia);
chrome.webNavigation.onHistoryStateUpdated.addListener(clearMedia);
chrome.tabs.onRemoved.addListener(tabId => {
  inOrder(mediaKey(tabId), () => session.remove([mediaKey(tabId), jobKey(tabId), headersKey(tabId)])).catch(report);
});

chrome.webRequest.onHeadersReceived.addListener(details => {
  const { tabId, type, statusCode, responseHeaders, method, timeStamp } = details;
  if (tabId < 0 || method !== 'GET' || ![200, 206, 304].includes(statusCode) ||
      (details.documentLifecycle && details.documentLifecycle !== 'active')) return;
  if (type === 'main_frame') {
    const key = headersKey(tabId);
    const origin = httpUrl(details.url)?.origin;
    if (origin) inOrder(mediaKey(tabId), () => session.set({ [key]: { origin, findings: identifyHeaders(responseHeaders) } })).catch(report);
    return;
  }
  const mime = responseHeaders?.find(header => header.name.toLowerCase() === 'content-type')?.value ?? '';
  const source = identifyMedia(details.url, mime, {
    partial: statusCode === 206, network: true, element: type === 'media'
  });
  if (source) remember(tabId, [source], timeStamp).catch(report);
}, { urls: ['http://*/*', 'https://*/*'], types: ['main_frame', 'media', 'xmlhttprequest', 'other'] }, ['responseHeaders']);

async function scanTechnology(tabId, url) {
  const frame = await chrome.webNavigation.getFrame({ tabId, frameId: 0 });
  if (!frame?.documentId || frame.url !== url) throw new Error('Sayfa değişti. Tekrar tarayın.');
  const target = { tabId, documentIds: [frame.documentId] };
  const key = headersKey(tabId);
  const [[page], runtime, stored] = await Promise.all([
    chrome.scripting.executeScript({ target, func: collectPageSignals }),
    chrome.scripting.executeScript({ target, func: collectRuntimeSignals, world: 'MAIN' }).catch(() => []),
    inOrder(mediaKey(tabId), () => session.get(key))
  ]);
  const headers = stored[key];
  return identifyTechnologies(page?.result, runtime[0]?.result, headers?.origin === httpUrl(url)?.origin ? headers.findings : []);
}

async function readShieldInfo(tabId, url) {
  if (!url) return { protocol: '' };
  const protocol = url.protocol === 'https:' ? 'HTTPS' : 'HTTP';
  if (!await chrome.permissions.contains({ permissions: ['cookies'] })) {
    return { protocol, cookieStatus: 'permission' };
  }

  try {
    const stores = await chrome.cookies.getAllCookieStores();
    const store = stores.find(entry => entry.tabIds.includes(tabId));
    if (!store) return { protocol, cookieStatus: 'unavailable' };

    url.search = '';
    const filter = { url: url.href, storeId: store.id };
    const partition = protocol === 'HTTPS' && typeof chrome.cookies.getPartitionKey === 'function'
      ? await chrome.cookies.getPartitionKey({ tabId, frameId: 0 }).catch(() => null) : null;
    const partitionKey = partition?.partitionKey;
    const [cookies, partitioned] = await Promise.all([
      chrome.cookies.getAll(filter),
      partitionKey?.topLevelSite ? chrome.cookies.getAll({ ...filter, partitionKey }) : []
    ]);

    return {
      protocol,
      cookieStatus: 'ready',
      cookies: [...cookies, ...partitioned].map(cookie => ({
        name: cookie.name,
        domain: cookie.domain,
        path: cookie.path,
        secure: cookie.secure,
        httpOnly: cookie.httpOnly,
        sameSite: cookie.sameSite,
        session: cookie.session,
        expirationDate: cookie.expirationDate,
        partitioned: Boolean(cookie.partitionKey)
      }))
    };
  } catch {
    return { protocol, cookieStatus: 'unavailable' };
  }
}

async function startDownload(tabId, id) {
  const { items } = await inOrder(mediaKey(tabId), () => getMedia(tabId));
  const item = items.find(candidate => candidate.id === id);
  if (!item) throw new Error('Video listesi değişti. Listeyi yenileyin.');
  const tab = await chrome.tabs.get(tabId);
  const title = mediaTitle(item, item.title || tab.title);
  if (item.format === 'dash') throw new Error('DASH indirme bu sürümde desteklenmiyor.');
  if (item.format === 'hls') {
    const page = await chrome.tabs.create({ active: false });
    try {
      await session.set({ [jobKey(page.id)]: { url: item.url, title } });
      await chrome.tabs.update(page.id, { url: chrome.runtime.getURL('hls.html'), active: true });
    } catch (error) {
      await session.remove(jobKey(page.id));
      await chrome.tabs.remove(page.id).catch(() => {});
      throw error;
    }
    return;
  }
  await chrome.downloads.download({ url: item.url, filename: safeFilename(title, item.format), saveAs: true });
}

async function saveScreenshot(tab, host) {
  if (!tab.active) throw new Error('Görüntüsünü almak istediğiniz sekmeyi açın.');
  let image;
  try {
    image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch {
    throw new Error('Bu sekmenin ekran görüntüsü alınamadı.');
  }
  const current = await chrome.tabs.get(tab.id);
  if (!current.active || current.url !== tab.url || current.windowId !== tab.windowId) {
    throw new Error('Sekme değişti. Ekran görüntüsünü yeniden alın.');
  }
  const timestamp = new Date().toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '-');
  const title = host ? `Surfinary - ${timestamp} - ${host}` : `Surfinary - ${timestamp}`;
  await chrome.downloads.download({ url: image, filename: safeFilename(title, 'png'), saveAs: true });
}

async function handleMessage(message, sender) {
  if (message.type === 'appearance') {
    const host = httpUrl(sender.tab?.url)?.hostname;
    const config = await readProtection();
    if (host && sender.documentId && config.enabled && !matchingException(host, config.exceptions)) {
      await chrome.scripting.insertCSS({
        css: cosmeticCss(httpUrl(sender.url)?.hostname ?? ''),
        origin: 'USER',
        target: { tabId: sender.tab.id, documentIds: [sender.documentId] }
      });
    }
    const themeHost = httpUrl(sender.url)?.hostname;
    if (sender.tab && themeHost && sender.documentId && sender.frameId === 0) {
      await inOrder(`theme:${sender.tab.id}`, () => syncTheme(sender.tab.id, sender.documentId, themeHost)).catch(() => {});
    }
    return;
  }
  if (message.type === 'sources' && sender.tab && Array.isArray(message.sources)) {
    if (sender.documentLifecycle && sender.documentLifecycle !== 'active') return;
    const sources = message.sources.slice(0, 30).map(url => identifyMedia(url)).filter(Boolean);
    if (sources.length) await remember(sender.tab.id, sources, Date.now(), String(message.title ?? '').slice(0, 200));
    return;
  }

  if (sender.url !== chrome.runtime.getURL('popup.html') || !Number.isInteger(message.tabId)) return;
  const { tabId } = message;
  const tab = await chrome.tabs.get(tabId);
  const url = httpUrl(tab.url);
  const host = url?.hostname ?? '';
  if (message.type === 'shield-info') return readShieldInfo(tabId, url);
  if (message.type === 'screenshot') return inOrder('screenshots', () => saveScreenshot(tab, host));
  if (message.type === 'full-screenshot') return inOrder('screenshots', () => fullScreenshot(tab));
  if (browserTools.has(message.type)) {
    const run = () => runBrowserTool(message.type, tab, message);
    if (message.type.startsWith('session-')) return inOrder('savedSessions', run);
    if (message.type === 'theme-set') return inOrder(`theme:${tab.id}`, run);
    return run();
  }
  if (message.type === 'technology') return host ? scanTechnology(tabId, tab.url) : [];
  if (message.type === 'download') return startDownload(tabId, message.id);
  if (message.type === 'toggle-global' || (message.type === 'toggle-site' && host)) {
    await updateProtection(message.type, host);
  }
  if (message.type === 'scan' && host) await chrome.tabs.sendMessage(tabId, { type: 'scan-page' }).catch(() => {});

  const config = await readProtection();
  const { items } = await inOrder(mediaKey(tabId), () => getMedia(tabId));
  return {
    host,
    enabled: config.enabled,
    exception: matchingException(host, config.exceptions),
    items: items.map(item => ({
      id: item.id,
      title: mediaTitle(item, item.title || tab.title),
      format: item.format,
      host: new URL(item.url).hostname
    }))
  };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  handleMessage(message, sender).then(value => respond({ value }), error => respond({ error: error.message }));
  return true;
});
