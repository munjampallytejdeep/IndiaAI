import { execSync } from 'node:child_process';
import { config } from 'dotenv';
import { createDb, loadDataset, seed } from '@twiggy/db';

/** Migrates and seeds the test database. Synthetic fixtures live only here, never in the app database. */
export default async function setup() {
  config({ quiet: true });
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set');
  if (url === process.env.DATABASE_URL) throw new Error('TEST_DATABASE_URL must differ from DATABASE_URL');
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
  const db = createDb(url);
  await seed(db, loadDataset());
  await db.$disconnect();
}