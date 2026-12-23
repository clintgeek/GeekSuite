process.env.KEY_VAULT_SECRET = 'cd'.repeat(32);
const mod = (p) => new URL(p, import.meta.url).pathname;
import { describe, test, expect, jest, beforeEach } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const gh = {
  isConfigured: jest.fn(() => true),
  buildAuthUrl: jest.fn(() => 'https://accounts.google.com/consent'),
  verifyState: jest.fn(),
  exchangeCode: jest.fn(),
  saveConnection: jest.fn(),
  syncUser: jest.fn(async () => ({})),
  getStatus: jest.fn(async () => ({ connected: true })),
  disconnect: jest.fn(async () => ({ removed: true })),
};
class GoogleHealthError extends Error { constructor(m, o = {}) { super(m); this.code = o.code; } }
jest.unstable_mockModule(mod('../../services/googleHealthService.js'), () => ({ __esModule: true, default: gh, GoogleHealthError }));
const hs = { setSource: jest.fn(), compare: jest.fn() };
jest.unstable_mockModule(mod('../../services/healthSourceService.js'), () => ({ __esModule: true, default: hs }));
jest.unstable_mockModule(mod('../../middleware/auth.js'), () => ({
  authenticateToken: (req, _res, next) => { req.user = { id: 'u1' }; next(); },
  optionalAuth: (_req, _res, next) => next(),
}));

const { default: routes } = await import('../../routes/googleHealthRoutes.js');
const app = express();
app.use(express.json());
app.use('/api/google-health', routes);

beforeEach(() => { jest.clearAllMocks(); gh.isConfigured.mockReturnValue(true); });

describe('GET /callback (browser redirect from Google, no session)', () => {
  test('a forged or expired state is refused before anything is exchanged', async () => {
    gh.verifyState.mockReturnValue(null);
    await request(app).get('/api/google-health/callback?code=c&state=bad').expect(400);
    expect(gh.exchangeCode).not.toHaveBeenCalled();
  });
  test('a valid state saves the connection and redirects to Settings', async () => {
    gh.verifyState.mockReturnValue('u1');
    gh.exchangeCode.mockResolvedValue({ refresh_token: 'r' });
    gh.saveConnection.mockResolvedValue({ missingScopes: [] });
    const r = await request(app).get('/api/google-health/callback?code=c&state=ok').expect(302);
    expect(r.headers.location).toBe('/settings?googleHealth=connected');
    expect(gh.saveConnection).toHaveBeenCalledWith('u1', { refresh_token: 'r' });
  });
  test('an unticked scope is reported, and no first sync is started', async () => {
    gh.verifyState.mockReturnValue('u1');
    gh.exchangeCode.mockResolvedValue({});
    gh.saveConnection.mockResolvedValue({ missingScopes: ['x'] });
    const r = await request(app).get('/api/google-health/callback?code=c&state=ok').expect(302);
    expect(r.headers.location).toBe('/settings?googleHealth=scopes');
    expect(gh.syncUser).not.toHaveBeenCalled();
  });
  test('the user pressing Deny comes back as denied', async () => {
    gh.verifyState.mockReturnValue('u1');
    const r = await request(app).get('/api/google-health/callback?error=access_denied&state=ok').expect(302);
    expect(r.headers.location).toBe('/settings?googleHealth=denied');
  });
  test('a Google failure redirects with error, never a stack trace', async () => {
    gh.verifyState.mockReturnValue('u1');
    gh.exchangeCode.mockRejectedValue(new Error('boom'));
    const r = await request(app).get('/api/google-health/callback?code=c&state=ok').expect(302);
    expect(r.headers.location).toBe('/settings?googleHealth=error');
  });
});

describe('authenticated routes', () => {
  test('connect returns the consent URL for the signed-in user', async () => {
    const r = await request(app).get('/api/google-health/connect').expect(200);
    expect(r.body.data.url).toContain('accounts.google.com');
    expect(gh.buildAuthUrl).toHaveBeenCalledWith('u1');
  });
  test('connect says so plainly when the server has no Google credentials', async () => {
    gh.isConfigured.mockReturnValue(false);
    await request(app).get('/api/google-health/connect').expect(503);
  });
  test('sync of a needs-reconnect user is a 409 the UI can act on', async () => {
    gh.syncUser.mockRejectedValueOnce(new GoogleHealthError('needs reconnect', { code: 'needs_reconnect' }));
    const r = await request(app).post('/api/google-health/sync').send({}).expect(409);
    expect(r.body.code).toBe('needs_reconnect');
  });
  test('sync clamps days to 1..14', async () => {
    await request(app).post('/api/google-health/sync').send({ days: 999 }).expect(200);
    expect(gh.syncUser).toHaveBeenCalledWith('u1', { days: 14 });
  });
  test('disconnect and status work', async () => {
    await request(app).delete('/api/google-health/disconnect').expect(200);
    await request(app).get('/api/google-health/status').expect(200);
  });
});

describe('PUT /source', () => {
  test('passes the choice to the seam and returns it', async () => {
    hs.setSource.mockResolvedValue({ source: 'google' });
    const r = await request(app).put('/api/google-health/source').send({ source: 'google' }).expect(200);
    expect(hs.setSource).toHaveBeenCalledWith('u1', 'google');
    expect(r.body.data).toEqual({ source: 'google' });
  });
  test('switching to google with no connection is a 409 with the reason', async () => {
    hs.setSource.mockRejectedValue(Object.assign(new Error('Connect Google Health before switching to it'), { status: 409 }));
    const r = await request(app).put('/api/google-health/source').send({ source: 'google' }).expect(409);
    expect(r.body.error).toMatch(/Connect Google Health/);
  });
  test('an unexpected failure is a 500 without internals', async () => {
    hs.setSource.mockRejectedValue(new Error('mongo exploded'));
    const r = await request(app).put('/api/google-health/source').send({ source: 'garmin' }).expect(500);
    expect(JSON.stringify(r.body)).not.toMatch(/mongo/);
  });
});

describe('GET /compare', () => {
  test('defaults to 14 days and passes end through', async () => {
    hs.compare.mockResolvedValue({ days: [] });
    await request(app).get('/api/google-health/compare?end=2026-12-21').expect(200);
    expect(hs.compare).toHaveBeenCalledWith('u1', { end: '2026-12-21', days: 14 });
  });
  test('a non-number days is a 400 before anything is read', async () => {
    await request(app).get('/api/google-health/compare?days=lots').expect(400);
    expect(hs.compare).not.toHaveBeenCalled();
  });
  test('a bad date from the seam is a 400', async () => {
    hs.compare.mockRejectedValue(Object.assign(new Error('date must be YYYY-MM-DD'), { status: 400 }));
    await request(app).get('/api/google-health/compare?end=nope').expect(400);
  });
});
