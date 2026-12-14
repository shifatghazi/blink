// Applies db/schema.sql to the database in DATABASE_URL.
// Usage: DATABASE_URL=postgres://... npm run db:migrate
import { readFile } from "node:fs/promises";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Set DATABASE_URL first.");
  process.exit(1);
}

const local = /localhost|127\.0\.0\.1/.test(url);
const client = new pg.Client({ connectionString: url, ssl: local ? undefined : { rejectUnauthorized: true } });
const sql = await readFile(new URL("../db/schema.sql", import.meta.url), "utf8");

await client.connect();
await client.query(sql);
await client.end();
console.log("Schema applied.");
