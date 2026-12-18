// Encrypts Shopify secrets at rest with AES-256-GCM, keyed from APP_SECRET.
const crypto = require('crypto');

let appSecret = process.env.APP_SECRET;
if (!appSecret) {
  appSecret = 'dev-only-insecure-secret-change-me';
  if (process.env.NODE_ENV === 'production') {
    console.warn('[warn] APP_SECRET is not set. Set a long random APP_SECRET in your hosting environment.');
  }
}
const key = crypto.createHash('sha256').update(appSecret).digest();

function encrypt(text) {
  if (!text) return '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}

function decrypt(blob) {
  if (!blob) return '';
  try {
    const [, iv, tag, ct] = blob.split(':');
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
  } catch (e) {
    console.warn('[warn] Could not decrypt a stored secret (did APP_SECRET change?). Re-enter it in Admin.');
    return '';
  }
}

module.exports = { encrypt, decrypt, appSecret };
