import { assertLoopbackOpenCodeUrl } from './opencode-url.js';

describe('assertLoopbackOpenCodeUrl', () => {
  it.each([
    'http://127.0.0.1:4097',
    'http://localhost:4097',
    'https://localhost:4097',
    'http://[::1]:4097',
  ])('accepts %s', (url) => {
    expect(() => assertLoopbackOpenCodeUrl(url)).not.toThrow();
  });

  it.each([
    'http://192.168.1.20:4097',
    'http://10.0.0.5:4097',
    'http://172.16.0.4:4097',
    'https://opencode.example.com',
    'http://localhost.evil.com:4097',
    'http://user:pass@localhost:4097',
    'ftp://localhost:4097',
    'not-a-url',
    'http://127.0.0.1:4097/path?x=1',
  ])('rejects %s', (url) => {
    expect(() => assertLoopbackOpenCodeUrl(url)).toThrow();
  });
});
