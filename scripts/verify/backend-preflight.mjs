import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Static triage, not a PostgreSQL parser or proof that replay is safe.
// Never return SQL excerpts, URLs, headers or credential literals.
export function auditMigrations(migrations, databaseTypes) {
  const findings = [];
  const createdTables = new Set();
  const policies = new Set();
  const flag = (file, code, index, sql) => findings.push({
    file, code, line: sql.slice(0, index).split('\n').length,
  });
  for (const { name, sql: source } of [...migrations].sort((a, b) => a.name.localeCompare(b.name))) {
    // Mask comments while preserving offsets/lines. Quoted/dynamic SQL still
    // needs human review; this scanner deliberately never certifies replay.
    const sql = source.replace(/--[^\r\n]*|\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\r\n]/g, ' '));
    if (!/^\d{14}_.*\.sql$/.test(name)) flag(name, 'MIGRATION_NAME_REQUIRES_CLI_HISTORY_CHECK', 0, sql);
    for (const match of sql.matchAll(/\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z_][a-z_0-9]*)"?/gi)) createdTables.add(match[1].toLowerCase());
    for (const [code, pattern] of [
      ['UNSUPPORTED_CREATE_POLICY_IF_NOT_EXISTS', /\bcreate\s+policy\s+if\s+not\s+exists\b/gi],
      ['OUTBOUND_HTTP_REQUIRES_ISOLATION', /\bnet\s*\.\s*http_(?:post|get)\s*\(/gi],
      ['SCHEDULED_JOB_REQUIRES_ISOLATION', /\bcron\s*\.\s*schedule\s*\(/gi],
      ['CONCURRENT_INDEX_REQUIRES_EXECUTION_REVIEW', /\bcreate\s+(?:unique\s+)?index\s+concurrently\b/gi],
    ]) for (const match of sql.matchAll(pattern)) flag(name, code, match.index, sql);
    for (const match of sql.matchAll(/\b(create|drop)\s+policy\s+(?:if\s+exists\s+)?(?:"([^"]+)"|([a-z_][a-z_0-9]*))\s+on\s+(?:public\.)?"?([a-z_][a-z_0-9]*)"?/gi)) {
      const key = `${match[4].toLowerCase()}:${match[2] ?? match[3]}`;
      if (match[1].toLowerCase() === 'drop') policies.delete(key);
      else {
        if (policies.has(key)) flag(name, 'DUPLICATE_POLICY_REQUIRES_REVIEW', match.index, sql);
        policies.add(key);
      }
    }
  }
  const tableSection = databaseTypes.match(/    Tables: \{([\s\S]*?)    Views: \{/);
  if (!tableSection) findings.push({ file: 'src/integrations/supabase/types.ts', code: 'GENERATED_TABLE_INVENTORY_UNREADABLE', line: 1 });
  const typedTables = tableSection ? [...tableSection[1].matchAll(/^      ([a-z_][a-z_0-9]*): \{/gm)].map(match => match[1]) : [];
  const missingTableDefinitions = typedTables.filter(name => !createdTables.has(name)).sort();
  return {
    status: findings.length || missingTableDefinitions.length ? 'BLOCKED' : 'REQUIRES_DISPOSABLE_REPLAY_VERIFICATION',
    scope: 'Static repository scan only. No SQL executed. No live schema or credentials inspected.',
    migrationCount: migrations.length,
    createdTableCount: createdTables.size,
    typedTableCount: typedTables.length,
    missingTableDefinitions,
    findings,
  };
}

async function main() {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const directory = path.join(root, 'supabase/migrations');
  const names = (await readdir(directory)).filter(name => name.endsWith('.sql'));
  const migrations = await Promise.all(names.map(async name => ({ name, sql: await readFile(path.join(directory, name), 'utf8') })));
  const report = auditMigrations(migrations, await readFile(path.join(root, 'src/integrations/supabase/types.ts'), 'utf8'));
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (report.status === 'BLOCKED') process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    process.stderr.write('Backend preflight could not read the required repository inputs.\n');
    process.exitCode = 2;
  });
}
