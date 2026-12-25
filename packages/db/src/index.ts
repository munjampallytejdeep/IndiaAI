import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/client.ts';
import type { Dataset } from './dataset.ts';

export { Prisma, PrismaClient };
export * from './dataset.ts';
export type Db = PrismaClient;
export type Tx = Prisma.TransactionClient;

export function createDb(connectionString: string, poolSize = 10): Db {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max: poolSize }) });
}

/** Upserts by source ID in one transaction, so running it twice changes nothing. */
export async function seed(db: Db, data: Dataset): Promise<void> {
  const restaurants = data.restaurants.map((r) => ({
    id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: r.description, lat: r.lat, lng: r.lng,
    rating: r.rating, open_hours: r.open_hours, is_open: r.is_open, price_band: r.price_band,
  }));
  const dishes = data.dishes.map(({ price, ...d }) => ({ ...d, price_paise: Math.round(price * 100) }));
  await db.$transaction([
    db.$executeRaw`
      INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(restaurants)}::jsonb) AS x(
        id text, name text, city text, cuisine text, description text, lat float8, lng float8, rating float8,
        open_hours text, is_open bool, price_band int)
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, city = excluded.city, cuisine = excluded.cuisine,
        description = excluded.description, lat = excluded.lat, lng = excluded.lng, rating = excluded.rating,
        open_hours = excluded.open_hours, is_open = excluded.is_open, price_band = excluded.price_band`,
    db.$executeRaw`
      INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price_paise, prep_minutes, rating)
      SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
        ARRAY(SELECT jsonb_array_elements_text(allergens)), price_paise, prep_minutes, rating
      FROM jsonb_to_recordset(${JSON.stringify(dishes)}::jsonb) AS x(
        id text, restaurant_id text, name text, veg_type text, jain_friendly bool, spice_level int, allergens jsonb,
        price_paise int, prep_minutes int, rating float8)
      ON CONFLICT (id) DO UPDATE SET restaurant_id = excluded.restaurant_id, name = excluded.name,
        veg_type = excluded.veg_type, jain_friendly = excluded.jain_friendly, spice_level = excluded.spice_level,
        allergens = excluded.allergens, price_paise = excluded.price_paise, prep_minutes = excluded.prep_minutes,
        rating = excluded.rating`,
  ]);
}
