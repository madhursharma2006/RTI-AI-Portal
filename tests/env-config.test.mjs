import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ANTHROPIC_MODEL,
  isAiConfigured,
  getAnthropicModel,
  analyzeRTI,
  generateDraft,
} from '../lib/ai.js';
import { getDepartment } from '../lib/departments.js';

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

test('isAiConfigured ignores missing, empty, and whitespace-only ANTHROPIC_API_KEY values', async () => {
  for (const val of [undefined, '', '   ', '\t\n  ']) {
    await withEnv({ ANTHROPIC_API_KEY: val }, async () => {
      assert.equal(isAiConfigured(), false);
    });
  }
  await withEnv({ ANTHROPIC_API_KEY: '  test-key-placeholder  ' }, async () => {
    assert.equal(isAiConfigured(), true);
  });
});

test('getAnthropicModel defaults to DEFAULT_ANTHROPIC_MODEL and trims configured model ID', async () => {
  for (const val of [undefined, '', '   ']) {
    await withEnv({ ANTHROPIC_MODEL: val }, async () => {
      assert.equal(getAnthropicModel(), DEFAULT_ANTHROPIC_MODEL);
    });
  }
  await withEnv({ ANTHROPIC_MODEL: '  claude-sonnet-5-5  ' }, async () => {
    assert.equal(getAnthropicModel(), 'claude-sonnet-5-5');
  });
});

test('analyzeRTI and generateDraft fall back cleanly when ANTHROPIC_API_KEY is whitespace-only', async () => {
  await withEnv({ ANTHROPIC_API_KEY: '   \n\t  ' }, async () => {
    const analysis = await analyzeRTI({
      subject: 'Road pothole repair near market',
      description: 'Please provide tender and contractor details for highway road repair.',
    });
    assert.equal(analysis.engine, 'rules');
    assert.equal(analysis.departmentId, 'works');

    const draft = await generateDraft({
      rti: {
        id: 'RTI-2026-9999',
        applicantName: 'Test Citizen',
        subject: 'Road pothole repair near market',
        description: 'Please provide tender and contractor details.',
        createdAt: '2026-11-28T10:00:00.000Z',
        ai: analysis,
      },
      department: getDepartment('works'),
      similar: [],
    });
    assert.match(draft, /RTI Application No\. RTI-2026-9999/);
    assert.match(draft, /Section 19\(1\)/);
  });
});
