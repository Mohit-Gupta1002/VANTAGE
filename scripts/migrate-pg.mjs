import { getDefaultDbPath } from "../src/lib/storage/index.ts";
import { SqliteIntelligenceStore } from "../src/lib/storage/sqliteStore.ts";
import { PostgresIntelligenceStore } from "../src/lib/storage/postgresStore.ts";
import { migrateSqliteToPostgres } from "../src/lib/storage/migrateSqliteToPostgres.ts";

async function main() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error("Error: DATABASE_URL is required to migrate SQLite -> PostgreSQL.");
    process.exit(1);
  }
  const sqlitePath = process.argv[2] || getDefaultDbPath();
  const overwriteProfile = process.argv.includes("--overwrite-profile");

  const sqlite = new SqliteIntelligenceStore(sqlitePath);
  const pg = new PostgresIntelligenceStore(databaseUrl);
  try {
    const report = await migrateSqliteToPostgres(sqlite, pg, {
      overwriteTargetProfile: overwriteProfile,
    });
    console.log(JSON.stringify(report, null, 2));
    if (!report.integrityVerified) {
      process.exit(2);
    }
  } finally {
    await sqlite.close();
    await pg.close();
  }
}

main().catch((err) => {
  console.error("SQLite -> PostgreSQL migration failed:", err);
  process.exit(1);
});
