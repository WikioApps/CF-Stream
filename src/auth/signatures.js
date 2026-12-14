import { enc, hex } from '../shared/bytes.js';

let KEY = null,
  KEY_SECRET = null;

function hmacKey(env) {
  if (KEY_SECRET !== env.SECRET) {
    KEY_SECRET = env.SECRET;
    KEY = crypto.subtle.importKey(
      'raw',
      enc.encode(env.SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify'],
    );
  }
  return KEY;
}

const signedData = (parts, exp, uid) => enc.encode(exp + '\n' + uid + '\n' + parts.join('\n'));

export async function sign(env, parts, exp, uid) {
  return hex(await crypto.subtle.sign('HMAC', await hmacKey(env), signedData(parts, exp, uid)));
}

export async function verify(env, parts, exp, uid, sig) {
  if (!/^[0-9a-f]{64}$/.test(sig)) return false;
  const raw = Uint8Array.from(sig.match(/../g), (h) => parseInt(h, 16));
  return crypto.subtle.verify('HMAC', await hmacKey(env), raw, signedData(parts, exp, uid));
}
