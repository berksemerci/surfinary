import { loadHls, writeHls } from './hls.js';
import { safeFilename } from './media.js';

const byId = id => document.getElementById(id);
const save = byId('save');
const cancel = byId('cancel');
const status = byId('status');
const progress = byId('progress');
const variants = byId('variants');
const tab = await chrome.tabs.getCurrent();
const key = `hls:${tab?.id}`;
const job = (await chrome.storage.session.get(key))[key];
let options = [];
let controller;

function description() {
  const stream = options[variants.value];
  status.textContent = `${stream.extension.toUpperCase()} · ${stream.parts.length} parça. Kayıt bitene kadar bu sekmeyi açık tutun.`;
}

try {
  if (!job) throw new Error('İndirme bulunamadı. Videoyu eklenti menüsünden yeniden seçin.');
  if (typeof window.showSaveFilePicker !== 'function') throw new Error('Bu tarayıcı HLS dosyası kaydetmeyi desteklemiyor.');
  byId('title').textContent = job.title;
  const result = await loadHls(job.url, new AbortController().signal);
  options = result.options ?? [result];
  variants.replaceChildren(...options.map((option, index) => new Option(option.label || `Seçenek ${index + 1}`, String(index))));
  byId('quality').hidden = options.length < 2;
  description();
  save.disabled = false;
} catch (error) {
  status.textContent = error.message;
}

variants.addEventListener('change', description);
cancel.addEventListener('click', () => controller?.abort());
save.addEventListener('click', async () => {
  const stream = options[variants.value];
  const filename = safeFilename(job.title, stream.extension);
  save.disabled = true;
  variants.disabled = true;
  let writable;
  try {
    const file = await window.showSaveFilePicker({ suggestedName: filename });
    writable = await file.createWritable();
    controller = new AbortController();
    cancel.hidden = false;
    progress.hidden = false;
    progress.max = stream.parts.length;
    progress.value = 0;
    status.textContent = 'Video parçaları indiriliyor…';
    await writeHls(stream, writable, controller.signal, (done, total) => {
      progress.value = done;
      status.textContent = `${done} / ${total} parça kaydedildi.`;
    });
    cancel.hidden = true;
    await writable.close();
    status.textContent = `${file.name} kaydedildi.`;
  } catch (error) {
    await writable?.abort().catch(() => {});
    status.textContent = error.name === 'AbortError' ? 'Kayıt iptal edildi.' : error.message;
    progress.hidden = true;
  } finally {
    controller = undefined;
    cancel.hidden = true;
    save.disabled = false;
    variants.disabled = false;
  }
});
