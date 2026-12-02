const byId = id => document.getElementById(id);

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function button(text, action) {
  const control = node('button', text, 'quiet');
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

export function installBrowserTools(request) {
  const setStatus = (id, text) => { byId(id).textContent = text; };
  async function action(control, status, operation) {
    control.disabled = true;
    setStatus(status, 'İşleniyor…');
    try { setStatus(status, await operation()); }
    catch (error) { setStatus(status, error.message); }
    finally { control.disabled = false; }
  }

  const cleaned = byId('clean-url');
  const linkResult = byId('link-result');
  byId('link-clean').addEventListener('click', event => action(event.currentTarget, 'link-status', async () => {
    linkResult.hidden = true;
    cleaned.value = '';
    const result = await request('clean-link');
    cleaned.value = result.url;
    linkResult.hidden = false;
    return result.removed ? `${result.removed} takip parametresi kaldırıldı.` : 'Bilinen bir takip parametresi bulunmadı.';
  }));
  byId('link-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(cleaned.value);
      setStatus('link-status', 'Bağlantı kopyalandı.');
    } catch {
      cleaned.select();
      setStatus('link-status', 'Bağlantıyı seçili alandan kopyalayabilirsiniz.');
    }
  });

  const imageList = byId('image-list');
  const downloadImages = byId('images-download');
  const scanImages = byId('images-scan');
  const chosen = () => [...imageList.querySelectorAll('input:checked')].map(box => box.value);
  imageList.addEventListener('change', () => { downloadImages.disabled = !chosen().length; });
  scanImages.addEventListener('click', () => action(scanImages, 'images-status', async () => {
    imageList.replaceChildren();
    downloadImages.disabled = true;
    const images = await request('find-images');
    imageList.replaceChildren(...images.map(source => {
      const item = node('li');
      const label = node('label', '', 'tool-actions');
      const check = node('input');
      check.type = 'checkbox';
      check.value = source;
      check.checked = true;
      const url = new URL(source);
      const name = url.pathname.split('/').pop() || url.hostname;
      const text = node('span', name);
      text.title = source;
      label.append(check, text);
      item.append(label);
      return item;
    }));
    downloadImages.disabled = !images.length;
    return images.length ? `${images.length} görsel bulundu.` : 'Sayfada indirilebilir görsel bulunamadı.';
  }));
  downloadImages.addEventListener('click', async () => {
    scanImages.disabled = true;
    try {
      await action(downloadImages, 'images-status', async () => {
        const { count, total } = await request('download-images', { urls: chosen() });
        return `${count} / ${total} görsel indirmeye gönderildi.`;
      });
    } finally {
      scanImages.disabled = false;
      downloadImages.disabled = !chosen().length;
    }
  });

  const design = byId('design-results');
  byId('design-scan').addEventListener('click', event => action(event.currentTarget, 'design-status', async () => {
    design.replaceChildren();
    const { colors, fonts, rules, readableSheets, totalSheets, properties, selection } =
      await request('design-inspect', { selector: byId('design-selector').value });
    if (properties.length) {
      design.append(node('li', `Öğe · ${selection}`));
      for (const [name, value] of properties) design.append(node('li', `${name}: ${value}`));
    }
    for (const color of colors) {
      const row = node('li', '', 'tool-actions');
      const swatch = node('span', '', 'color-swatch');
      swatch.style.backgroundColor = color;
      row.append(swatch, node('span', color));
      design.append(row);
    }
    for (const font of fonts) design.append(node('li', font));
    const selected = selection === 'missing' ? ' Seçiciyle eşleşen öğe yok.' : selection === 'invalid' ? ' CSS seçicisi geçersiz.' : '';
    return `CSS: ${readableSheets} / ${totalSheets} stil sayfası okunabildi · ${rules} kural.${selected}`;
  }));

  async function listSessions() {
    const list = byId('sessions-list');
    const sessions = await request('session-list');
    list.replaceChildren(...sessions.map(session => {
      const card = node('details', '', 'feature-details');
      const summary = node('summary', `${session.name} · ${session.tabs.length} sekme`);
      const controls = node('div', '', 'tool-actions');
      const restore = (control, index) => action(control, 'sessions-status', async () => {
        const { count, total } = await request('session-restore', { id: session.id, index });
        return `${count} / ${total} sekme açıldı.`;
      });
      controls.append(
        button('Tümünü aç', event => restore(event.currentTarget)),
        button('Kaydı sil', event => action(event.currentTarget, 'sessions-status', async () => {
          await request('session-delete', { id: session.id });
          await listSessions();
          return 'Oturum kaydı silindi.';
        }))
      );
      const tabs = node('ul', '', 'tool-list');
      session.tabs.forEach((title, index) => {
        const row = node('li');
        row.append(button(title, event => restore(event.currentTarget, index)));
        tabs.append(row);
      });
      card.append(summary, controls, tabs);
      return card;
    }));
    if (!sessions.length) list.append(node('p', 'Kayıtlı oturum yok.', 'tool-status'));
  }
  byId('sessions-form').addEventListener('submit', event => {
    event.preventDefault();
    action(byId('sessions-save'), 'sessions-status', async () => {
      const name = byId('sessions-name');
      const { count } = await request('session-save', { name: name.value });
      name.value = '';
      await listSessions();
      return `${count} sekme kaydedildi.`;
    });
  });

  byId('archive-save').addEventListener('click', event => action(event.currentTarget, 'archive-status', async () => {
    await request('archive-page');
    return 'HTML arşivi tarayıcının indirmelerine gönderildi.';
  }));

  byId('video-settings').addEventListener('submit', event => {
    event.preventDefault();
    action(byId('video-apply'), 'video-status', async () => {
      const { count } = await request('tune-video', { rate: byId('video-rate').valueAsNumber, volume: byId('video-volume').valueAsNumber / 100 });
      return count ? `${count} video güncellendi.` : 'Sayfada video bulunamadı.';
    });
  });
  const theme = byId('theme-mode');
  theme.addEventListener('change', async () => {
    await action(theme, 'theme-status', async () => {
      await request('theme-set', { mode: theme.value });
      return 'Site görünümü güncellendi.';
    });
    await loadTheme();
  });
  async function loadTheme() {
    try {
      const { mode, unsupported } = await request('theme-get');
      theme.value = mode;
      theme.disabled = Boolean(unsupported);
    } catch (error) { setStatus('theme-status', error.message); }
  }

  return tab => {
    if (tab.id === 'sessions-tab') listSessions().catch(error => setStatus('sessions-status', error.message));
    if (tab.id === 'tune-tab') loadTheme();
  };
}
