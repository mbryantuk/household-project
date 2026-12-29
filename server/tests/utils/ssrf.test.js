// Mock DNS so URL-validation tests are deterministic and need no network.
jest.mock('dns', () => ({
  promises: { lookup: jest.fn() },
}));

const dns = require('dns');
const {
  assertSafeWebhookUrl,
  isPrivateAddress,
  isPrivateIPv4,
  isPrivateIPv6,
} = require('../../utils/ssrf');

describe('isPrivateIPv4', () => {
  it.each([
    ['127.0.0.1', true], // loopback
    ['10.0.0.5', true], // private
    ['172.16.0.1', true], // private (low edge)
    ['172.31.255.255', true], // private (high edge)
    ['192.168.1.1', true], // private
    ['169.254.169.254', true], // link-local / cloud metadata
    ['100.64.0.1', true], // CGNAT
    ['198.18.0.1', true], // benchmarking
    ['224.0.0.1', true], // multicast
    ['255.255.255.255', true], // reserved
    ['0.0.0.1', true], // this-network
  ])('flags %s as private', (ip) => {
    expect(isPrivateIPv4(ip)).toBe(true);
  });

  it.each([
    ['8.8.8.8', false],
    ['93.184.216.34', false],
    ['172.15.0.1', false], // just below 172.16/12
    ['172.32.0.1', false], // just above 172.31/12
    ['11.0.0.1', false],
    ['100.128.0.1', false], // just above CGNAT
  ])('allows %s', (ip) => {
    expect(isPrivateIPv4(ip)).toBe(false);
  });
});

describe('isPrivateIPv6', () => {
  it.each([
    ['::1', true], // loopback
    ['::', true], // unspecified
    ['fe80::1', true], // link-local
    ['fc00::1', true], // unique-local
    ['fd00::1', true], // unique-local
    ['ff02::1', true], // multicast
    ['::ffff:127.0.0.1', true], // IPv4-mapped loopback
    ['::ffff:10.0.0.1', true], // IPv4-mapped private
  ])('flags %s as private', (ip) => {
    expect(isPrivateIPv6(ip)).toBe(true);
  });

  it.each([
    ['2001:4860:4860::8888', false], // public
    ['2606:4700:4700::1111', false], // public
  ])('allows %s', (ip) => {
    expect(isPrivateIPv6(ip)).toBe(false);
  });
});

describe('isPrivateAddress', () => {
  it('detects both families', () => {
    expect(isPrivateAddress('127.0.0.1')).toBe(true);
    expect(isPrivateAddress('::1')).toBe(true);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
  });

  it('fails closed on unrecognised input', () => {
    expect(isPrivateAddress('not-an-ip')).toBe(true);
  });
});

describe('assertSafeWebhookUrl', () => {
  beforeEach(() => dns.promises.lookup.mockReset());

  it('rejects non-http(s) schemes before any lookup', async () => {
    await expect(assertSafeWebhookUrl('ftp://example.com/x')).rejects.toThrow(/http or https/);
    await expect(assertSafeWebhookUrl('file:///etc/passwd')).rejects.toThrow(/http or https/);
    expect(dns.promises.lookup).not.toHaveBeenCalled();
  });

  it('rejects malformed URLs', async () => {
    await expect(assertSafeWebhookUrl('not a url')).rejects.toThrow(/Invalid webhook URL/);
  });

  it('rejects localhost', async () => {
    dns.promises.lookup.mockResolvedValue([{ address: '127.0.0.1' }]);
    await expect(assertSafeWebhookUrl('http://localhost/hook')).rejects.toThrow(
      /private or reserved/
    );
  });

  it('rejects private IP literals (cloud metadata)', async () => {
    dns.promises.lookup.mockResolvedValue([{ address: '169.254.169.254' }]);
    await expect(assertSafeWebhookUrl('http://169.254.169.254/latest/meta-data/')).rejects.toThrow(
      /private or reserved/
    );
  });

  it('rejects hostnames that resolve to private IPs', async () => {
    dns.promises.lookup.mockResolvedValue([{ address: '10.0.0.5' }]);
    await expect(assertSafeWebhookUrl('http://internal.example.com/hook')).rejects.toThrow(
      /private or reserved/
    );
  });

  it('rejects when ANY resolved address is private', async () => {
    dns.promises.lookup.mockResolvedValue([
      { address: '93.184.216.34' },
      { address: '192.168.1.1' },
    ]);
    await expect(assertSafeWebhookUrl('http://dual.example.com/hook')).rejects.toThrow(
      /private or reserved/
    );
  });

  it('rejects unresolvable hostnames', async () => {
    dns.promises.lookup.mockRejectedValue(new Error('ENOTFOUND'));
    await expect(assertSafeWebhookUrl('http://nope.example.com/hook')).rejects.toThrow(
      /could not be resolved/
    );
  });

  it('allows public http(s) URLs', async () => {
    dns.promises.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
    await expect(assertSafeWebhookUrl('https://hooks.example.com/wh')).resolves.toBeTruthy();
  });
});
