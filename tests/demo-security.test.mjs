import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { isDemoModeEnabled, isDemoUser, getDemoLoginPresets } from '../lib/demo.js';
import { authenticateUser, resolveSessionUser } from '../lib/session.js';
import { signSessionToken } from '../lib/jwt.js';
import { buildSeedData } from '../lib/db.js';

function withEnv(vars, fn) {
  const prev = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const k of Object.keys(vars)) {
        if (prev[k] === undefined) delete process.env[k];
        else process.env[k] = prev[k];
      }
    });
}

const PROD_SECRET = 'test-only-demo-security-secret-32-chars';

// --- 1. Demo mode configuration ---

test('isDemoModeEnabled disables demo mode in production by default and honors explicit opt-in', async () => {
  await withEnv({ NODE_ENV: 'production', ENABLE_DEMO_ACCOUNTS: undefined }, () => {
    assert.equal(isDemoModeEnabled(), false);
  });
  await withEnv({ NODE_ENV: 'production', ENABLE_DEMO_ACCOUNTS: '' }, () => {
    assert.equal(isDemoModeEnabled(), false);
  });
  await withEnv({ NODE_ENV: 'production', ENABLE_DEMO_ACCOUNTS: 'false' }, () => {
    assert.equal(isDemoModeEnabled(), false);
  });
  await withEnv({ NODE_ENV: 'production', ENABLE_DEMO_ACCOUNTS: 'true' }, () => {
    assert.equal(isDemoModeEnabled(), true);
  });
  await withEnv({ NODE_ENV: 'development', ENABLE_DEMO_ACCOUNTS: undefined }, () => {
    assert.equal(isDemoModeEnabled(), true);
  });
});

// --- 2. Demo user detection ---

test('isDemoUser identifies legacy and marked demo accounts without misclassifying normal users', () => {
  // Legacy accounts without isDemo flag
  assert.equal(isDemoUser({ id: 'u_citizen', email: 'other@example.com', role: 'citizen' }), true);
  assert.equal(isDemoUser({ id: 'u_custom', email: 'citizen@example.com', role: 'citizen' }), true);
  assert.equal(isDemoUser({ id: 'u_off_health', email: 'x@gov.in', role: 'officer' }), true);
  assert.equal(isDemoUser({ id: 'u_custom', email: 'officer.works@gov.in', role: 'officer' }), true);
  assert.equal(isDemoUser({ id: 'u_custom', email: 'custom@example.com', isDemo: true }), true);

  // Ordinary registered citizen and officer accounts
  assert.equal(isDemoUser({ id: 'u_m3k9x1', email: 'ananya.verma@example.com', role: 'citizen' }), false);
  assert.equal(isDemoUser({ id: 'u_off_custom1', email: 'pio.custom@state.gov.in', role: 'officer' }), false);
  assert.equal(isDemoUser({ id: 'u_off_99', email: 'officer.custom@gov.in', role: 'officer' }), false);
  assert.equal(isDemoUser(null), false);
});

// --- 3. Seeding ---

test('buildSeedData omits demo users in production without opt-in and preserves archive records', async () => {
  await withEnv({ NODE_ENV: 'production', ENABLE_DEMO_ACCOUNTS: undefined }, () => {
    const prodSeed = buildSeedData();
    assert.equal(prodSeed.users.length, 0);
    assert.equal(prodSeed.records.length, 15);
  });

  await withEnv({ NODE_ENV: 'development', ENABLE_DEMO_ACCOUNTS: undefined }, () => {
    const devSeed = buildSeedData();
    assert.equal(devSeed.users.length, 14);
    assert.ok(devSeed.users.every((u) => u.isDemo === true));
    assert.equal(devSeed.records.length, 15);
  });
});

// --- 4. Login protection ---

test('authenticateUser blocks legacy demo credentials in production while allowing normal users', async () => {
  const users = [
    {
      id: 'u_citizen',
      email: 'citizen@example.com',
      role: 'citizen',
      passwordHash: bcrypt.hashSync('citizen123', 10),
    },
    {
      id: 'u_off_health',
      email: 'officer.health@gov.in',
      role: 'officer',
      departmentId: 'health',
      passwordHash: bcrypt.hashSync('officer123', 10),
    },
    {
      id: 'u_real_1',
      email: 'real.citizen@example.com',
      role: 'citizen',
      passwordHash: bcrypt.hashSync('realpass99', 10),
    },
  ];

  await withEnv({ NODE_ENV: 'production', ENABLE_DEMO_ACCOUNTS: undefined }, () => {
    assert.equal(authenticateUser(users, 'citizen@example.com', 'citizen123'), null);
    assert.equal(authenticateUser(users, 'officer.health@gov.in', 'officer123'), null);
    const real = authenticateUser(users, 'real.citizen@example.com', 'realpass99');
    assert.equal(real?.id, 'u_real_1');
  });

  await withEnv({ NODE_ENV: 'development', ENABLE_DEMO_ACCOUNTS: undefined }, () => {
    assert.equal(authenticateUser(users, 'citizen@example.com', 'citizen123')?.id, 'u_citizen');
    assert.equal(authenticateUser(users, 'officer.health@gov.in', 'officer123')?.id, 'u_off_health');
  });
});

// --- 5. Session protection ---

test('resolveSessionUser rejects pre-issued demo JWTs in production unless explicitly opted in', async () => {
  const users = [
    { id: 'u_citizen', email: 'citizen@example.com', role: 'citizen' },
    { id: 'u_off_works', email: 'officer.works@gov.in', role: 'officer', departmentId: 'works' },
    { id: 'u_real_1', email: 'real.citizen@example.com', role: 'citizen' },
  ];

  await withEnv({ NODE_ENV: 'production', JWT_SECRET: PROD_SECRET, ENABLE_DEMO_ACCOUNTS: undefined }, async () => {
    const demoCitizenTok = await signSessionToken({ uid: 'u_citizen', role: 'citizen' });
    const demoOfficerTok = await signSessionToken({ uid: 'u_off_works', role: 'officer' });
    const realUserTok = await signSessionToken({ uid: 'u_real_1', role: 'citizen' });

    assert.equal(await resolveSessionUser(demoCitizenTok, users), null);
    assert.equal(await resolveSessionUser(demoOfficerTok, users), null);
    assert.equal((await resolveSessionUser(realUserTok, users))?.id, 'u_real_1');
  });

  await withEnv({ NODE_ENV: 'production', JWT_SECRET: PROD_SECRET, ENABLE_DEMO_ACCOUNTS: 'true' }, async () => {
    const demoCitizenTok = await signSessionToken({ uid: 'u_citizen', role: 'citizen' });
    assert.equal((await resolveSessionUser(demoCitizenTok, users))?.id, 'u_citizen');
  });
});

// --- 6. UI credential preset gating ---

test('getDemoLoginPresets returns null in production by default and presets only when enabled', async () => {
  await withEnv({ NODE_ENV: 'production', ENABLE_DEMO_ACCOUNTS: undefined }, () => {
    assert.equal(getDemoLoginPresets(), null);
  });

  await withEnv({ NODE_ENV: 'production', ENABLE_DEMO_ACCOUNTS: 'true' }, () => {
    const presets = getDemoLoginPresets();
    assert.equal(presets?.citizen.email, 'citizen@example.com');
    assert.equal(presets?.officer.email, 'officer.health@gov.in');
  });

  await withEnv({ NODE_ENV: 'development', ENABLE_DEMO_ACCOUNTS: undefined }, () => {
    assert.ok(getDemoLoginPresets());
  });
});
