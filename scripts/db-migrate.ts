/**
 * Apply the committed migrations in drizzle/ to the database in DATABASE_URL.
 * Additive only. Prints counts and table names, never the URL or raw errors.
 * Run: pnpm db:migrate
 */
import { neon } from "@neondatabase/serverless";
import { config } from "dotenv";
import { drizzle } from "drizzle-orm/neon-http";
import { migrate } from "drizzle-orm/neon-http/migrator";

config({ quiet: true });

async function main() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is not set");
  const sql = neon(url);
  const db = drizzle(sql);

  const countApplied = async () => {
    const found = await sql`select to_regclass('drizzle.__drizzle_migrations') as t`;
    if (!found[0].t) return 0;
    const rows = await sql`select count(*)::int as n from drizzle.__drizzle_migrations`;
    return rows[0].n as number;
  };

  const before = await countApplied();
  await migrate(db, { migrationsFolder: "drizzle" });
  const after = await countApplied();
  console.log(`applied ${after - before} migrations (${after} in total)`);

  const tables = await sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`;
  console.log(`tables: ${tables.map((t) => t.table_name).join(", ")}`);
}

main().catch((error: unknown) => {
  // The message of a driver error can echo connection details: print the type only.
  console.error(`db:migrate failed (${error instanceof Error ? error.name : "unknown error"})`);
  process.exit(1);
});
