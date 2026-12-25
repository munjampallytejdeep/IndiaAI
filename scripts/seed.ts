import { config } from 'dotenv';
import { createDb, loadDataset, seed } from '@twiggy/db';

config({ quiet: true });
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
const db = createDb(url);
try {
  await seed(db, loadDataset());
  console.log(`Seeded: ${await db.restaurant.count()} restaurants (${await db.restaurant.count({ where: { isOpen: false } })} closed), ${await db.dish.count()} dishes.`);
} finally {
  await db.$disconnect();
}
