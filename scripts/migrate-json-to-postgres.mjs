import 'dotenv/config';
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.ts';
import { MigrationError, redactDatabaseUrl, runJsonMigration } from '../lib/json-migration.js';

const sourcePath = path.join(process.cwd(), 'data', 'db.json');
const connectionString = process.env.DATABASE_URL;

if (!connectionString || !connectionString.trim()) {
  console.error('[ERROR] Missing DATABASE_URL environment variable.');
  process.exit(1);
}

console.log('=== RTI-AI Portal: JSON-to-PostgreSQL Data Migration ===');
console.log(`Source JSON      : ${sourcePath}`);
console.log(`Destination DB   : ${redactDatabaseUrl(connectionString)}`);

const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

try {
  const report = await runJsonMigration({
    prisma,
    sourcePath,
    expectedDbName: 'rti_ai_portal',
  });

  console.log('\n--- Migration Summary ---');
  console.log(`Source Size / SHA-256 : ${report.byteLength} bytes | ${report.beforeHash}`);
  console.log(`After SHA-256 Match   : ${report.hashMatched ? 'VERIFIED (unchanged)' : 'MISMATCH'} (${report.afterHash})`);
  console.log(`Archive Sentinel User : ${report.usesArchiveSentinel ? 'u_archive (isSystemArchive=true, passwordHash=null)' : 'not needed'}`);

  console.log('\nReconciled Counts:');
  for (const [entity, stats] of Object.entries(report.appliedCounts)) {
    console.log(`  - ${entity}: ${JSON.stringify(stats)}`);
  }

  console.log('\nDestination Table Totals (Post-Validation PASS):');
  for (const [entity, total] of Object.entries(report.destinationCounts)) {
    console.log(`  - ${entity}: ${total}`);
  }

  console.log('\nYear-Specific RtiSequence:');
  for (const seq of report.sequences) {
    console.log(`  - ${seq.year}: lastValue = ${seq.lastValue}`);
  }

  if (report.warnings.length > 0) {
    console.log('\nWarnings:');
    report.warnings.forEach((w) => console.log(`  ! ${w}`));
  }

  console.log('\nStatus: SUCCESS');
} catch (err) {
  const stage = err instanceof MigrationError ? err.stage : 'unexpected';
  console.error(`\n[MIGRATION FAILED at stage "${stage}"] ${err.message}`);
  if (err instanceof MigrationError && err.details) {
    console.error('Details:', JSON.stringify(err.details, null, 2));
  }
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
