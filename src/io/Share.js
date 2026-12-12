// Shareable maps in the URL hash: index.html#m=<base64url(JSON)>.
// Unicode-safe, and short enough that a 12x12 map fits in a link.

export function encodeMap(def) {
  const json = JSON.stringify(def);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeMap(token) {
  let bin = String(token).replace(/-/g, '+').replace(/_/g, '/');
  while (bin.length % 4) bin += '=';
  const bytes = Uint8Array.from(atob(bin), (ch) => ch.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function shareUrl(def) {
  return `${location.origin}${location.pathname}#m=${encodeMap(def)}`;
}

export function mapFromHash() {
  const m = /[#&]m=([^&]+)/.exec(location.hash || '');
  if (!m) return null;
  try {
    return decodeMap(m[1]);
  } catch {
    return null;
  }
}
