const encoder = new TextEncoder();
const decoder = new TextDecoder();
const personalVaultKey = 'callback-vault-v1';
const demoVaultKey = 'callback-demo-vault-v1';
const demoPassword = '123';

function encode(bytes) {
  return btoa(Array.from(new Uint8Array(bytes), (byte) => String.fromCharCode(byte)).join(''));
}

function decode(encoded) {
  return Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
}

async function derive(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256'},
    material,
    {name: 'AES-GCM', length: 256},
    false,
    ['encrypt', 'decrypt'],
  );
}

export function readVault(storageKey = personalVaultKey) {
  const saved = localStorage.getItem(storageKey);
  return saved ? JSON.parse(saved) : null;
}

export async function openVault(password, saved, storageKey = personalVaultKey) {
  const salt = saved ? decode(saved.salt) : crypto.getRandomValues(new Uint8Array(16));
  const key = await derive(password, salt);
  const data = saved
    ? JSON.parse(decoder.decode(await crypto.subtle.decrypt(
      {name: 'AES-GCM', iv: decode(saved.iv)}, key, decode(saved.ciphertext),
    )))
    : {onboarded: false, context: {}, providers: [], calls: []};
  return {key, salt, data, storageKey};
}

export async function writeVault({key, salt, data, storageKey}) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, key, encoder.encode(JSON.stringify(data)));
  localStorage.setItem(storageKey, JSON.stringify({salt: encode(salt), iv: encode(iv), ciphertext: encode(ciphertext)}));
}

export async function openDemoVault() {
  const demo = readVault(demoVaultKey);
  if (demo) return openVault(demoPassword, demo, demoVaultKey);

  const existing = readVault();
  if (existing) {
    try {
      // Earlier demos used the default slot with this published demo password.
      return await openVault(demoPassword, existing);
    } catch {
      // Leave a vault with a personal password in its own slot.
    }
  }
  const unlocked = await openVault(demoPassword, null, demoVaultKey);
  await writeVault(unlocked);
  return unlocked;
}
