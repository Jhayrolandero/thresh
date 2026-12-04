import { defineConfig } from "drizzle-kit";

// Generate only reads the schema; applying migrations is scripts/db-migrate.ts.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/features/treasury/data/db/schema.ts",
  out: "./drizzle",
});
