import test from 'node:test';
import assert from 'node:assert/strict';
import { getSafeRedirectPath } from '../lib/redirect.js';

test('allows safe same-origin relative paths', () => {
  assert.equal(getSafeRedirectPath('/dashboard'), '/dashboard');
  assert.equal(getSafeRedirectPath('/dashboard/settings'), '/dashboard/settings');
  assert.equal(getSafeRedirectPath('/track'), '/track');
  assert.equal(getSafeRedirectPath('/application/RTI-2025-0001?tab=timeline#top'), '/application/RTI-2025-0001?tab=timeline#top');
  assert.equal(getSafeRedirectPath('/'), '/');
});

test('rejects external absolute URLs', () => {
  assert.equal(getSafeRedirectPath('https://evil.example'), '/dashboard');
  assert.equal(getSafeRedirectPath('http://evil.example/dashboard'), '/dashboard');
  assert.equal(getSafeRedirectPath('HTTPS://evil.example'), '/dashboard');
});

test('rejects protocol-relative URLs', () => {
  assert.equal(getSafeRedirectPath('//evil.example'), '/dashboard');
  assert.equal(getSafeRedirectPath('///evil.example'), '/dashboard');
  assert.equal(getSafeRedirectPath('//evil.example/dashboard'), '/dashboard');
});

test('rejects dangerous URI schemes', () => {
  assert.equal(getSafeRedirectPath('javascript:alert(1)'), '/dashboard');
  assert.equal(getSafeRedirectPath('JAVASCRIPT:alert(1)'), '/dashboard');
  assert.equal(getSafeRedirectPath('data:text/html,<script>alert(1)</script>'), '/dashboard');
  assert.equal(getSafeRedirectPath('vbscript:msgbox(1)'), '/dashboard');
});

test('rejects backslash and encoded/control-character URL confusion', () => {
  assert.equal(getSafeRedirectPath('\\\\evil.example'), '/dashboard');
  assert.equal(getSafeRedirectPath('/\\evil.example'), '/dashboard');
  assert.equal(getSafeRedirectPath('\\/evil.example'), '/dashboard');
  assert.equal(getSafeRedirectPath('/dashboard\\@evil.example'), '/dashboard');
  assert.equal(getSafeRedirectPath('/%2f/evil.example'), '/dashboard');
  assert.equal(getSafeRedirectPath('/%5cevil.example'), '/dashboard');
  assert.equal(getSafeRedirectPath('java\tscript:alert(1)'), '/dashboard');
  assert.equal(getSafeRedirectPath('/dashboard\n//evil.example'), '/dashboard');
});

test('falls back to /dashboard for empty or missing values', () => {
  assert.equal(getSafeRedirectPath(''), '/dashboard');
  assert.equal(getSafeRedirectPath('   '), '/dashboard');
  assert.equal(getSafeRedirectPath(null), '/dashboard');
  assert.equal(getSafeRedirectPath(undefined), '/dashboard');
  assert.equal(getSafeRedirectPath(123), '/dashboard');
});
