import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRtiDeadline } from '../lib/rti-deadline.js';

const HOURS_48_MS = 48 * 60 * 60 * 1000;
const DAYS_30_MS = 30 * 24 * 60 * 60 * 1000;
const BASE_NOW = new Date('2026-11-28T10:00:00.000Z');

test('normal urgency (checkbox false, AI normal) gets 30-day deadline', () => {
  const res = resolveRtiDeadline({ urgent: false, priority: 'normal', now: BASE_NOW });
  assert.equal(res.isUrgent, false);
  assert.equal(res.createdAt, BASE_NOW.toISOString());
  assert.equal(new Date(res.dueDate).getTime() - BASE_NOW.getTime(), DAYS_30_MS);
});

test('manually selected urgency (checkbox true, AI normal) gets 48-hour deadline', () => {
  const res = resolveRtiDeadline({ urgent: true, priority: 'normal', now: BASE_NOW });
  assert.equal(res.isUrgent, true);
  assert.equal(new Date(res.dueDate).getTime() - BASE_NOW.getTime(), HOURS_48_MS);
});

test('BUG-01 regression: AI-classified urgency with unchecked box gets 48-hour deadline', () => {
  const res = resolveRtiDeadline({ urgent: false, priority: 'urgent', now: BASE_NOW });
  assert.equal(res.isUrgent, true);
  assert.equal(new Date(res.dueDate).getTime() - BASE_NOW.getTime(), HOURS_48_MS);
});

test('both checkbox true and AI urgent get 48-hour deadline', () => {
  const res = resolveRtiDeadline({ urgent: true, priority: 'urgent', now: BASE_NOW });
  assert.equal(res.isUrgent, true);
  assert.equal(new Date(res.dueDate).getTime() - BASE_NOW.getTime(), HOURS_48_MS);
});

test('non-boolean checkbox values like string "false" do not trigger urgency', () => {
  for (const bad of ['false', 'true', 1, null, undefined, {}]) {
    const res = resolveRtiDeadline({ urgent: bad, priority: 'normal', now: BASE_NOW });
    assert.equal(res.isUrgent, false);
    assert.equal(new Date(res.dueDate).getTime() - BASE_NOW.getTime(), DAYS_30_MS);
  }
});
