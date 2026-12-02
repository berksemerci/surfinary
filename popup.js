import { clearKeyPanel } from './key-panel.js';
import { installBrowserTools } from './tools-panel.js';

const byId = id => document.getElementById(id);
const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
const tabId = activeTab?.id;
const protection = byId('global');
const siteToggle = byId('site-toggle');
const reload = byId('reload');
const mediaTab = byId('media-tab');
const techTab = byId('tech-tab');
const keyTab = byId('key-tab');
const viewTabs = [...document.querySelectorAll('.views [role="tab"]')];
const notice = byId('notice');
const scan = byId('scan');
const screenshot = byId('screenshot');
const fullScreenshot = byId('full-screenshot');
const techScan = byId('tech-scan');
const shieldInfo = byId('shield-info');
const cookiePermission = byId('cookie-permission');
const cookieRefresh = byId('cookie-refresh');
const cookieList = byId('cookie-list');
const cookieStatus = byId('cookie-status');
const cookieDate = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short' });
const sameSiteLabels = new Map([
  ['strict', 'Strict'], ['lax', 'Lax'], ['no_restriction', 'None'], ['unspecified', 'Belirtilmedi']
]);
const pending = new Set();
let selection = '';
let state;
let revision = 0;
let mutation = false;
let scanned = false;
let shieldRevision = 0;

function message(text = '') {
  notice.hidden = !text;
  notice.textContent = text;
}

async function request(type, details = {}) {
  if (!Number.isInteger(tabId)) throw new Error('Etkin bir sekme bulunamadı.');
  const response = await chrome.runtime.sendMessage({ type, tabId, ...details });
  if (!response || response.error) throw new Error(response?.error || 'Eklentiye ulaşılamadı.');
  return response.value;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function cookieRow(cookie) {
  const row = element('li', 'cookie-row', '');
  const expiration = new Date(cookie.expirationDate * 1000);
  const lifetime = cookie.session ? 'Oturum çerezi' : Number.isFinite(expiration.getTime())
    ? `Bitiş: ${cookieDate.format(expiration)}` : 'Kalıcı çerez';
  row.append(
    element('strong', '', cookie.name || 'Adsız çerez'),
    element('p', '', `${cookie.domain}${cookie.path}`),
    element('p', '', `Secure: ${cookie.secure ? 'Var' : 'Yok'} · HttpOnly: ${cookie.httpOnly ? 'Var' : 'Yok'}`),
    element('p', '', `SameSite: ${sameSiteLabels.get(cookie.sameSite) ?? 'Belirtilmedi'}${cookie.partitioned ? ' · Bölümlenmiş' : ''}`),
    element('p', '', lifetime)
  );
  return row;
}

async function refreshShieldInfo() {
  const current = ++shieldRevision;
  const status = byId('shield-info-status');
  const connection = byId('connection');
  const cookiePanel = byId('cookie-panel');
  status.textContent = 'Site bilgileri yükleniyor…';
  connection.hidden = true;
  cookiePanel.hidden = true;
  cookieList.replaceChildren();
  try {
    const info = await request('shield-info');
    if (current !== shieldRevision) return;
    if (!info.protocol) {
      status.textContent = 'Bağlantı ve çerez bilgileri için bir web sayfası açın.';
      return;
    }
    const secureProtocol = info.protocol === 'HTTPS';
    status.textContent = '';
    connection.hidden = false;
    connection.dataset.protocol = info.protocol;
    byId('connection-protocol').textContent = info.protocol;
    byId('connection-description').textContent = secureProtocol
      ? 'Bu sayfa HTTPS kullanıyor. Sertifika durumu tarayıcının site bilgilerinde gösterilir.'
      : 'Bu sayfanın HTTP bağlantısı şifrelenmiyor.';

    cookiePanel.hidden = false;
    cookiePermission.hidden = info.cookieStatus !== 'permission';
    cookieRefresh.hidden = info.cookieStatus === 'permission';
    const cookies = info.cookies ?? [];
    cookieList.hidden = !cookies.length;
    if (info.cookieStatus === 'permission') {
      cookieStatus.textContent = 'Çerez özelliklerini göstermek için tarayıcı izni gerekiyor.';
    } else if (info.cookieStatus === 'unavailable') {
      cookieStatus.textContent = 'Çerez bilgileri şu anda okunamadı.';
    } else {
      cookieStatus.textContent = cookies.length ? `${cookies.length} çerez` : 'Bu sayfayla eşleşen çerez bulunamadı.';
      cookieList.replaceChildren(...cookies.map(cookieRow));
    }
  } catch {
    if (current === shieldRevision) status.textContent = 'Site bilgileri şu anda okunamadı.';
  }
}

function renderMedia(items) {
  const signature = JSON.stringify(items);
  if (signature === selection) return;
  selection = signature;
  const count = byId('count');
  count.hidden = !items.length;
  count.textContent = items.length;
  byId('media-empty').hidden = Boolean(items.length);
  byId('videos').replaceChildren(...items.map(item => {
    const row = element('li', 'result', '');
    const text = element('div', 'result-text', '');
    const title = element('strong', 'result-title', item.title);
    title.title = item.title;
    text.append(title, element('span', 'result-detail', `${item.format.toUpperCase()} · ${item.host}`));
    const download = element('button', 'small', item.format === 'hls' ? 'Kaydet' : 'İndir');
    download.type = 'button';
    download.disabled = item.format === 'dash' || pending.has(item.id);
    if (item.format === 'dash') download.textContent = 'Desteklenmiyor';
    download.addEventListener('click', async () => {
      message();
      pending.add(item.id);
      download.disabled = true;
      try {
        await request('download', { id: item.id });
        message(item.format === 'hls' ? 'Akış, yeni sekmede açıldı.' : 'İndirme tarayıcıya gönderildi.');
      } catch (error) {
        message(error.message);
      } finally {
        pending.delete(item.id);
        const active = [...byId('videos').querySelectorAll('button')].find(button => button.dataset.id === item.id);
        if (active) active.disabled = false;
      }
    });
    download.dataset.id = item.id;
    download.setAttribute('aria-label', `${item.title} — ${download.textContent}`);
    row.append(text, download);
    return row;
  }));
}

function render(newState) {
  state = newState;
  byId('site').textContent = state.host || 'Tarayıcı sayfası';
  byId('site').title = byId('site').textContent;
  protection.disabled = mutation;
  protection.setAttribute('aria-checked', String(state.enabled));
  byId('protection-state').textContent = !state.enabled ? 'Tüm sitelerde kapalı' :
    state.exception ? `${state.exception} için duraklatıldı` : state.host ? 'Bu sitede etkin' : 'Açık';
  siteToggle.disabled = mutation || !state.host || !state.enabled;
  siteToggle.textContent = state.exception ? 'Bu sitede yeniden aç' : 'Bu sitede duraklat';
  scan.disabled = !state.host;
  techScan.disabled = !state.host;
  renderMedia(state.items);
}

async function refresh(type = 'state') {
  const current = ++revision;
  try {
    const next = await request(type);
    if (current === revision) render(next);
  } catch (error) {
    if (current === revision) message(error.message);
  }
}

async function toggle(type) {
  if (mutation) return;
  mutation = true;
  render(state);
  message();
  try {
    await request(type);
    if (state.host) reload.hidden = false;
  } catch (error) {
    message(error.message);
  } finally {
    mutation = false;
    await refresh();
  }
}

async function technologies() {
  const list = byId('technologies');
  const empty = byId('tech-empty');
  if (!state?.host) {
    empty.textContent = 'Teknoloji tespiti için bir web sayfası açın.';
    return;
  }
  techScan.disabled = true;
  empty.hidden = false;
  empty.textContent = 'Teknolojiler aranıyor…';
  list.replaceChildren();
  try {
    const results = await request('technology');
    empty.hidden = Boolean(results.length);
    empty.textContent = 'Bu sayfada tanınan bir teknoloji bulunamadı.';
    list.replaceChildren(...results.map(item => {
      const row = element('li', 'result', '');
      const text = element('div', 'result-text', '');
      text.append(element('strong', 'result-title', item.name), element('span', 'result-detail', item.category));
      row.append(text);
      if (item.version) row.append(element('span', 'version', item.version));
      return row;
    }));
  } catch (error) {
    empty.textContent = error.message;
  } finally {
    scanned = true;
    techScan.disabled = false;
  }
}

const activateBrowserTool = installBrowserTools(request);

function select(tab) {
  if (tab !== keyTab) clearKeyPanel();
  for (const item of viewTabs) {
    const selected = item === tab;
    item.tabIndex = selected ? 0 : -1;
    item.setAttribute('aria-selected', String(selected));
    byId(item.getAttribute('aria-controls')).hidden = !selected;
  }
  if (tab === techTab && !scanned && !byId('tech-panel').hidden) technologies();
  activateBrowserTool(tab);
}

for (const [index, tab] of viewTabs.entries()) {
  tab.addEventListener('click', () => select(tab));
  tab.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const offset = event.key === 'ArrowLeft' ? -1 : 1;
    const next = event.key === 'Home' ? viewTabs[0] : event.key === 'End' ? viewTabs.at(-1) :
      viewTabs[(index + offset + viewTabs.length) % viewTabs.length];
    select(next);
    next.focus();
  });
}
scan.addEventListener('click', () => refresh('scan'));
for (const [control, type] of [[screenshot, 'screenshot'], [fullScreenshot, 'full-screenshot']]) {
  control.disabled = !Number.isInteger(tabId);
  control.addEventListener('click', async () => {
    screenshot.disabled = fullScreenshot.disabled = true;
    message(type === 'full-screenshot' ? 'Sayfa kaydırılarak yakalanıyor. Sekmeyi açık ve etkin tutun.' : '');
    try {
      await request(type);
      message('Ekran görüntüsü tarayıcının indirmelerine gönderildi.');
    } catch (error) { message(error.message); }
    finally { screenshot.disabled = fullScreenshot.disabled = false; }
  });
}
techScan.addEventListener('click', technologies);
shieldInfo.addEventListener('toggle', () => {
  if (shieldInfo.open) refreshShieldInfo();
  else {
    ++shieldRevision;
    cookieList.replaceChildren();
  }
});
cookieRefresh.addEventListener('click', refreshShieldInfo);
cookiePermission.addEventListener('click', async () => {
  cookiePermission.disabled = true;
  try {
    const granted = await chrome.permissions.request({ permissions: ['cookies'] });
    if (granted && shieldInfo.open) await refreshShieldInfo();
    else if (!granted) cookieStatus.textContent = 'Çerez izni verilmedi.';
  } catch {
    cookieStatus.textContent = 'Çerez izni istenemedi.';
  } finally {
    cookiePermission.disabled = false;
  }
});
chrome.tabs.onUpdated.addListener((changedTabId, change) => {
  if (changedTabId === tabId && shieldInfo.open && (change.url || change.status === 'complete')) refreshShieldInfo();
});
protection.addEventListener('click', () => toggle('toggle-global'));
siteToggle.addEventListener('click', () => toggle('toggle-site'));
reload.addEventListener('click', async () => {
  try { await chrome.tabs.reload(tabId); window.close(); } catch (error) { message(error.message); }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes[`media:${tabId}`]) refresh();
});
await refresh('scan');
