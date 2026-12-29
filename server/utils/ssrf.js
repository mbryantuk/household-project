const dns = require('dns').promises;
const { isIP } = require('net');

/**
 * SSRF PROTECTION HELPERS
 *
 * Guards user-supplied outbound URLs (currently webhook endpoints) so the server
 * can never be tricked into making requests to internal / reserved addresses
 * (loopback, RFC1918, link-local cloud-metadata, CGNAT, multicast, etc.).
 */

/** True if an IPv4 literal is in a private/reserved/loopback/link-local range. */
function isPrivateIPv4(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map(Number);
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local (cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a >= 224) return true; // 224.0.0.0/4 multicast + reserved
  return false;
}

/** True if an IPv6 literal is loopback/link-local/unique-local/multicast/unspecified. */
function isPrivateIPv6(ip) {
  let addr = ip.toLowerCase().split('%')[0]; // strip zone index (fe80::1%eth0)
  const mapped = addr.match(/^::ffff:(.+)$/); // IPv4-mapped (::ffff:x.x.x.x)
  if (mapped) {
    if (isIP(mapped[1]) === 4) return isPrivateIPv4(mapped[1]);
  }
  if (addr === '::' || addr === '::1') return true; // unspecified / loopback
  if (/^fe[89ab]/.test(addr)) return true; // fe80::/10 link-local
  if (/^f[cd]/.test(addr)) return true; // fc00::/7 unique-local (private)
  if (addr.startsWith('ff')) return true; // ff00::/8 multicast
  return false;
}

/** True if any address (v4 or v6) should never be called out to. */
function isPrivateAddress(ip) {
  const version = isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) return isPrivateIPv6(ip);
  return true; // unrecognised format → treat as unsafe (fail closed)
}

/**
 * True only if `hostname` is an IP literal (v4/v6) in a private/reserved range.
 *
 * Unlike isPrivateAddress() — which fails closed for non-IP input — this returns
 * false for hostnames, so it is safe for classifying request Origin/Host values
 * (e.g. deciding whether a CORS origin or cookie request came from the LAN).
 */
function isPrivateIpLiteral(hostname) {
  if (!hostname) return false;
  const bare = String(hostname).replace(/^\[|\]$/g, ''); // strip IPv6 brackets
  const version = isIP(bare);
  if (version === 0) return false; // not an IP literal (e.g. a hostname)
  return version === 4 ? isPrivateIPv4(bare) : isPrivateIPv6(bare);
}

/**
 * Validate an outbound URL and resolve its hostname, rejecting anything that is
 * not http(s) or that resolves to a private/reserved address.
 * @param {string} url
 * @throws {Error} with a human-readable reason when the URL is unsafe.
 * @returns {Promise<URL>} the parsed URL when safe.
 */
async function assertSafeWebhookUrl(url) {
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch {
    throw new Error('Invalid webhook URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Webhook URL must use http or https');
  }
  // URL.hostname keeps brackets around IPv6 literals; strip them for lookup.
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!hostname) throw new Error('Webhook URL has no hostname');

  let addresses;
  try {
    addresses = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error(`Webhook hostname could not be resolved: ${hostname}`);
  }
  if (!addresses || addresses.length === 0) {
    throw new Error(`Webhook hostname could not be resolved: ${hostname}`);
  }
  for (const { address } of addresses) {
    if (isPrivateAddress(address)) {
      throw new Error('Webhook URL resolves to a private or reserved address');
    }
  }
  return parsed;
}

module.exports = {
  assertSafeWebhookUrl,
  isPrivateAddress,
  isPrivateIpLiteral,
  isPrivateIPv4,
  isPrivateIPv6,
};
