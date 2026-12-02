const characterGroups = new Map([
  ['uppercase', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'],
  ['lowercase', 'abcdefghijklmnopqrstuvwxyz'],
  ['digits', '0123456789'],
  ['symbols', '!@#$%^&*()-_=+[]{}:,.?']
]);

export function generatePassword(length, selectedGroups, excludeAmbiguous = false) {
  if (!Number.isInteger(length) || length < 8 || length > 128) {
    throw new RangeError('Parola uzunluğu 8 ile 128 karakter arasında olmalı.');
  }
  const groups = [...new Set(selectedGroups)].map(name => characterGroups.get(name));
  if (!groups.length || groups.some(group => !group)) {
    throw new RangeError('En az bir geçerli karakter kümesi seçin.');
  }
  const allowed = excludeAmbiguous ? groups.map(group => group.replace(/[0O1lI]/g, '')) : groups;
  const alphabet = allowed.join('');
  const random = new Uint8Array(128);
  let cursor = random.length;
  const limit = 256 - (256 % alphabet.length);
  let password;

  // Discard bytes outside an even multiple of the alphabet size to avoid modulo bias.
  // Retrying whole candidates keeps all passwords that satisfy the chosen groups equally likely.
  do {
    password = '';
    while (password.length < length) {
      if (cursor === random.length) {
        crypto.getRandomValues(random);
        cursor = 0;
      }
      const byte = random[cursor++];
      if (byte < limit) password += alphabet[byte % alphabet.length];
    }
  } while (!allowed.every(group => [...group].some(character => password.includes(character))));

  return password;
}
