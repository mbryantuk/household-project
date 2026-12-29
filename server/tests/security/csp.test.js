const request = require('supertest');
const app = require('../../App');

/**
 * Regression test for the mobile/LAN white-screen bug.
 *
 * Helmet's default CSP directives include `upgrade-insecure-requests`, which
 * tells the browser to upgrade every HTTP subresource request to HTTPS. When
 * the app is served over plain HTTP on the LAN (http://10.10.2.1:4001), that
 * upgrade makes the JS/CSS bundles fail with ERR_SSL_PROTOCOL_ERROR, so the
 * HTML loads but React never renders -> blank white screen.
 *
 * The directive provides no benefit here (all assets are same-origin or
 * already HTTPS), so it must not be sent.
 */
describe('Content-Security-Policy', () => {
  it('does not force HTTPS upgrades (would break HTTP/LAN deployments)', async () => {
    const res = await request(app).post('/api/system/vitals').send({ test: true });

    const csp = res.headers['content-security-policy'];
    expect(csp).toBeDefined();
    expect(csp).not.toContain('upgrade-insecure-requests');
  });
});
