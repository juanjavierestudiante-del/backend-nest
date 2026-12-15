const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function assertLoopbackOpenCodeUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('OPENCODE_BASE_URL must be a valid URL.');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('OPENCODE_BASE_URL must use http or https.');
  }
  if (url.username || url.password) {
    throw new Error('OPENCODE_BASE_URL must not contain embedded credentials.');
  }
  if (url.search || url.hash) {
    throw new Error('OPENCODE_BASE_URL must not contain query or hash components.');
  }
  if (!LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error('OPENCODE_BASE_URL must point to loopback (127.0.0.1, localhost or ::1).');
  }
  return url;
}
