// Encrypts what a phone and the computer send each other, with the key from the QR code (AES-GCM).
// Whoever lacks the key can neither read a message nor make one that opens.
(function (root) {
  'use strict';
  const { subtle } = root.crypto;
  const enc = new TextEncoder();
  const importKey = key => {
    const bin = atob(key.replace(/-/g, '+').replace(/_/g, '/'));
    return subtle.importKey('raw', Uint8Array.from(bin, c => c.charCodeAt(0)), 'AES-GCM', false, ['encrypt', 'decrypt']);
  };
  // `to` is 'computer' or 'phone', so a message can't be sent back to where it came from.
  async function seal(key, to, value) {
    const iv = root.crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(to) }, await importKey(key), enc.encode(JSON.stringify(value))));
    const out = new Uint8Array(12 + data.length);
    out.set(iv); out.set(data, 12);
    return out;
  }
  // Throws when the message wasn't sealed with this key.
  async function open(key, to, bytes) {
    const b = new Uint8Array(bytes);
    const data = await subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: enc.encode(to) }, await importKey(key), b.slice(12));
    return JSON.parse(new TextDecoder().decode(data));
  }
  const api = { seal, open };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Seal = api;
})(globalThis);
