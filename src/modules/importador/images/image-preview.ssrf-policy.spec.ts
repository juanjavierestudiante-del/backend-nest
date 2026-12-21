import {
  DisabledPreviewDnsResolver,
  ImagePreviewSsrfPolicy,
  isPublicIpAddress,
} from './image-preview.ssrf-policy.js';
import {
  ImagePreviewRedirectError,
  ImagePreviewSsrfError,
} from './image-preview.errors.js';

class FakeResolver {
  calls: string[] = [];
  constructor(private readonly answers: Record<string, string[]> = {}) {}
  async resolve(hostname: string): Promise<string[]> {
    this.calls.push(hostname);
    const answer = this.answers[hostname];
    if (!answer) throw new Error('NXDOMAIN');
    return [...answer];
  }
}

const PUBLIC_V4 = '93.184.216.34';
const PUBLIC_V6 = '2606:4700:4700::1111';

describe('ImagePreviewSsrfPolicy', () => {
  it('acepta HTTPS público con DNS simulado que devuelve solo direcciones públicas', async () => {
    const resolver = new FakeResolver({ 'images.example.com': [PUBLIC_V4] });
    const policy = new ImagePreviewSsrfPolicy(resolver);
    const destination = await policy.validateDestination(
      'https://images.example.com:443/ruta/miniatura.jpg?x=1',
    );
    expect(destination.url.href).toBe(
      'https://images.example.com/ruta/miniatura.jpg?x=1',
    );
    expect(destination.hostname).toBe('images.example.com');
    expect(destination.port).toBe(443);
    expect(destination.addresses).toEqual([PUBLIC_V4]);
    expect(resolver.calls).toEqual(['images.example.com']);
  });

  it('rechaza HTTP, URLs malformadas, credenciales, controles y puertos no permitidos', async () => {
    const policy = new ImagePreviewSsrfPolicy(
      new FakeResolver({ 'images.example.com': [PUBLIC_V4] }),
    );
    const malformed = [
      'http://images.example.com/x.jpg',
      'ftp://images.example.com/x.jpg',
      'https://user:pass@images.example.com/x.jpg',
      'https://user@images.example.com/x.jpg',
      'https:///sin-host',
      'https://',
      'no-es-url',
      'https://images.example.com/x.jpg\n',
      'https://images.example.com\\@127.0.0.1/x.jpg',
      'https://images.example.com:8443/x.jpg',
      'https://images.example.com:80/x.jpg',
      'https://intranet/x.jpg',
      'https://images.example.com./x.jpg',
      'https://-bad.example.com/x.jpg',
      'https://bad_label.example.com/x.jpg',
      'https://images..example.com/x.jpg',
    ];
    for (const url of malformed) {
      await expect(policy.validateDestination(url)).rejects.toBeInstanceOf(
        ImagePreviewSsrfError,
      );
    }
  });

  it('rechaza hosts locales, internos y reservados sin resolverlos', async () => {
    const resolver = new FakeResolver({});
    const policy = new ImagePreviewSsrfPolicy(resolver);
    for (const host of [
      'localhost',
      'app.localhost',
      'servicio.local',
      'db.internal',
      'config.home.arpa',
      'x.invalid',
      'x.test',
      'x.example',
      'x.arpa',
    ]) {
      await expect(
        policy.validateDestination(`https://${host}/thumb.jpg`),
      ).rejects.toBeInstanceOf(ImagePreviewSsrfError);
    }
    expect(resolver.calls).toEqual([]);
  });

  it('rechaza IPv4 privadas, loopback, link-local, reservadas, multicast y documentación', async () => {
    const policy = new ImagePreviewSsrfPolicy(new FakeResolver({}));
    const blocked = [
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.255',
      '192.0.0.1',
      '192.0.2.1',
      '192.88.99.1',
      '192.168.1.1',
      '198.18.0.1',
      '198.51.100.1',
      '203.0.113.1',
      '224.0.0.1',
      '239.255.255.250',
      '240.0.0.1',
      '255.255.255.255',
    ];
    for (const ip of blocked) {
      await expect(
        policy.validateDestination(`https://${ip}/thumb.jpg`),
      ).rejects.toBeInstanceOf(ImagePreviewSsrfError);
    }
    expect(isPublicIpAddress('8.8.8.8')).toBe(true);
    expect(isPublicIpAddress('93.184.216.34')).toBe(true);
    const allowed = await policy.validateDestination('https://8.8.8.8/thumb.jpg');
    expect(allowed.addresses).toEqual(['8.8.8.8']);
  });

  it('rechaza IPv6 loopback, link-local, ULA, multicast, documentación y mapped privadas', async () => {
    const policy = new ImagePreviewSsrfPolicy(new FakeResolver({}));
    const blocked = [
      '::',
      '::1',
      'fe80::1',
      'fc00::1',
      'fd12:3456:789a::1',
      'ff02::1',
      '2001:db8::1',
      '2001:2::1',
      '2001:10::1',
      '2002::1',
      '::ffff:127.0.0.1',
      '::ffff:8.8.8.8',
      '64:ff9b::7f00:1',
    ];
    for (const ip of blocked) {
      await expect(
        policy.validateDestination(`https://[${ip}]/thumb.jpg`),
      ).rejects.toBeInstanceOf(ImagePreviewSsrfError);
    }
    expect(isPublicIpAddress(PUBLIC_V6)).toBe(true);
    const allowed = await policy.validateDestination(
      `https://[${PUBLIC_V6}]/thumb.jpg`,
    );
    expect(allowed.addresses).toEqual([PUBLIC_V6]);
  });

  it('rechaza DNS con múltiples direcciones si cualquiera no es pública, vacío o fallido', async () => {
    const mixed = new FakeResolver({
      'images.example.com': [PUBLIC_V4, '10.0.0.5'],
    });
    await expect(
      new ImagePreviewSsrfPolicy(mixed).validateDestination(
        'https://images.example.com/x.jpg',
      ),
    ).rejects.toBeInstanceOf(ImagePreviewSsrfError);

    const empty = new FakeResolver({ 'images.example.com': [] });
    await expect(
      new ImagePreviewSsrfPolicy(empty).validateDestination(
        'https://images.example.com/x.jpg',
      ),
    ).rejects.toBeInstanceOf(ImagePreviewSsrfError);

    const failed = new FakeResolver({});
    await expect(
      new ImagePreviewSsrfPolicy(failed).validateDestination(
        'https://images.example.com/x.jpg',
      ),
    ).rejects.toBeInstanceOf(ImagePreviewSsrfError);
  });

  it('el resolver por defecto está deshabilitado y no resuelve nombres', async () => {
    const policy = new ImagePreviewSsrfPolicy(new DisabledPreviewDnsResolver());
    await expect(
      policy.validateDestination('https://images.example.com/x.jpg'),
    ).rejects.toBeInstanceOf(ImagePreviewSsrfError);
  });

  it('valida redirecciones individualmente y limita su cantidad', async () => {
    const resolver = new FakeResolver({
      'public.example.com': [PUBLIC_V4],
      'private.example.com': ['10.0.0.8'],
    });
    const policy = new ImagePreviewSsrfPolicy(resolver);
    const publicDestination = await policy.validateDestination(
      'https://public.example.com/a.jpg',
    );
    const publicNext = await policy.validateRedirect(
      publicDestination,
      '/b.jpg',
      0,
    );
    expect(publicNext.url.href).toBe('https://public.example.com/b.jpg');

    await expect(
      policy.validateRedirect(
        publicDestination,
        'https://private.example.com/secret.jpg',
        0,
      ),
    ).rejects.toBeInstanceOf(ImagePreviewRedirectError);
    await expect(
      policy.validateRedirect(publicDestination, 'http://public.example.com/x.jpg', 0),
    ).rejects.toBeInstanceOf(ImagePreviewRedirectError);
    await expect(
      policy.validateRedirect(publicDestination, null, 0),
    ).rejects.toBeInstanceOf(ImagePreviewRedirectError);
    await expect(
      policy.validateRedirect(publicDestination, 'https://public.example.com/a.jpg', 3),
    ).rejects.toBeInstanceOf(ImagePreviewRedirectError);
  });
});
