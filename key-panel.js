import { generatePassword } from './password.js';

const form = document.getElementById('key-form');
const password = document.getElementById('key-password');
const visibility = document.getElementById('key-visibility');
const copy = document.getElementById('key-copy');
const status = document.getElementById('key-status');

export function clearKeyPanel() {
  password.value = '';
  password.type = 'password';
  visibility.textContent = 'Göster';
  visibility.disabled = true;
  copy.disabled = true;
  status.textContent = '';
}

form.addEventListener('submit', event => {
  event.preventDefault();
  const options = new FormData(form);
  clearKeyPanel();
  try {
    password.value = generatePassword(Number(options.get('length')), options.getAll('group'), options.has('exclude-ambiguous'));
    visibility.disabled = false;
    copy.disabled = false;
    status.textContent = 'Parola üretildi.';
  } catch (error) {
    status.textContent = error instanceof RangeError ? error.message : 'Parola üretilemedi.';
  }
});

form.addEventListener('input', clearKeyPanel);

visibility.addEventListener('click', () => {
  const reveal = password.type === 'password';
  password.type = reveal ? 'text' : 'password';
  visibility.textContent = reveal ? 'Gizle' : 'Göster';
});

copy.addEventListener('click', async () => {
  const value = password.value;
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    if (password.value === value) status.textContent = 'Parola panoya kopyalandı.';
  } catch {
    if (password.value === value) status.textContent = 'Kopyalanamadı. Parolayı gösterip elle kopyalayabilirsiniz.';
  }
});
