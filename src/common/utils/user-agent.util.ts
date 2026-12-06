/**
 * Minimal browser label for the access log. It intentionally avoids a full UA
 * parser dependency: the requirement only needs a readable browser name.
 */
export function detectarNavegador(userAgent?: string | null): string | null {
  if (!userAgent) return null;

  const ua = userAgent;
  if (/Edg\//.test(ua)) return 'Microsoft Edge';
  if (/OPR\/|Opera/.test(ua)) return 'Opera';
  if (/SamsungBrowser\//.test(ua)) return 'Samsung Internet';
  if (/Firefox\/|FxiOS\//.test(ua)) return 'Firefox';
  if (/CriOS\//.test(ua)) return 'Chrome';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  if (/curl\//i.test(ua)) return 'curl';
  if (/PostmanRuntime/i.test(ua)) return 'Postman';
  if (/okhttp/i.test(ua)) return 'OkHttp';

  return ua.slice(0, 120);
}
