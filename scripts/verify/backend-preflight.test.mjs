import assert from 'node:assert/strict';
import test from 'node:test';
import { auditMigrations } from './backend-preflight.mjs';

const types = '    Tables: {\n      profiles: {\n      entries: {\n    Views: {';
test('reports missing baselines and unsafe replay operations without source literals', () => {
  const sql = "create table entries(id int); CREATE POLICY IF NOT EXISTS hidden ON entries USING (true); select cron.schedule('job','* * * * *', 'select net.http_post(url:=\'https://secret.invalid\', headers:=\'Bearer SENSITIVE_SENTINEL\')');";
  const report = auditMigrations([{ name: '20260101000000_test.sql', sql }], types);
  assert.equal(report.status, 'BLOCKED');
  assert.deepEqual(report.missingTableDefinitions, ['profiles']);
  const codes = report.findings.map(item => item.code);
  assert.ok(codes.includes('UNSUPPORTED_CREATE_POLICY_IF_NOT_EXISTS'));
  assert.ok(codes.includes('OUTBOUND_HTTP_REQUIRES_ISOLATION'));
  assert.ok(codes.includes('SCHEDULED_JOB_REQUIRES_ISOLATION'));
  const text = JSON.stringify(report);
  for (const secret of ['secret.invalid', 'SENSITIVE_SENTINEL', 'Bearer']) assert.ok(!text.includes(secret));
});
test('detects duplicate policy creation but respects an explicit intervening drop', () => {
  const create = 'create policy "read" on entries using (true);';
  const scan = sql => auditMigrations([{ name: '20260101000000_test.sql', sql }], types);
  assert.ok(scan(create + create).findings.some(item => item.code === 'DUPLICATE_POLICY_REQUIRES_REVIEW'));
  assert.ok(!scan(create + 'drop policy if exists "read" on entries;' + create).findings.some(item => item.code === 'DUPLICATE_POLICY_REQUIRES_REVIEW'));
});
test('never labels a clean static scan as a successful replay', () => {
  const report = auditMigrations([{ name: '20260101000000_test.sql', sql: 'create table profiles(id int); create table entries(id int);' }], types);
  assert.equal(report.status, 'REQUIRES_DISPOSABLE_REPLAY_VERIFICATION');
});
test('fails closed when generated table inventory cannot be read', () => {
  assert.equal(auditMigrations([], '').status, 'BLOCKED');
});
test('does not count documentation comments as table definitions', () => {
  const report = auditMigrations([{ name: '20260101000000_test.sql', sql: '-- CREATE TABLE to illustrate\n/* create table profiles */\ncreate table entries(id int);' }], types);
  assert.equal(report.createdTableCount, 1);
  assert.deepEqual(report.missingTableDefinitions, ['profiles']);
});
