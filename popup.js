const byId = id => document.getElementById(id);
const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
const tabId = activeTab?.id;
const protection = byId('global');
const siteToggle = byId('site-toggle');
const reload = byId('reload');
const mediaTab = byId('media-tab');
const techTab = byId('tech-tab');
const notice = byId('notice');
const scan = byId('scan');
const techScan = byId('tech-scan');
const pending = new Set();
let selection = '';
let state;
let revision = 0;
let mutation = false;
let scanned = false;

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

function select(tab) {
  for (const item of [mediaTab, techTab]) {
    const selected = item === tab;
    item.tabIndex = selected ? 0 : -1;
    item.setAttribute('aria-selected', String(selected));
    byId(item.getAttribute('aria-controls')).hidden = !selected;
  }
  if (tab === techTab && !scanned && !byId('tech-panel').hidden) technologies();
}

for (const tab of [mediaTab, techTab]) {
  tab.addEventListener('click', () => select(tab));
  tab.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? mediaTab : event.key === 'End' ? techTab : tab === mediaTab ? techTab : mediaTab;
    select(next);
    next.focus();
  });
}
scan.addEventListener('click', () => refresh('scan'));
techScan.addEventListener('click', technologies);
protection.addEventListener('click', () => toggle('toggle-global'));
siteToggle.addEventListener('click', () => toggle('toggle-site'));
reload.addEventListener('click', async () => {
  try { await chrome.tabs.reload(tabId); window.close(); } catch (error) { message(error.message); }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes[`media:${tabId}`]) refresh();
});
await refresh('scan');
