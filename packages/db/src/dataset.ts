import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ALLERGENS, CITIES, CUISINES, VEG_TYPES } from '@twiggy/contracts';

export const DATASET_URL = 'https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip';
export const DATASET_SHA256 = 'c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f';
export const DATASET_DIR = path.join('data', 'twiggy_genie_v1');

const RestaurantRow = z.strictObject({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.enum(CITIES),
  cuisine: z.enum(CUISINES),
  description: z.string(),
  lat: z.number().min(6).max(38),
  lng: z.number().min(68).max(98),
  rating: z.number().min(0).max(5),
  open_hours: z.string().regex(/^\d\d:\d\d-\d\d:\d\d$/),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});
const DishRow = z.strictObject({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string(),
  name: z.string().min(1),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.enum(ALLERGENS)),
  price: z.number().min(0).max(100_000),
  prep_minutes: z.number().int().min(1).max(240),
  rating: z.number().min(0).max(5),
});
export interface Dataset { restaurants: z.infer<typeof RestaurantRow>[]; dishes: z.infer<typeof DishRow>[] }

function unique(ids: string[], what: string) {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new Error(`Duplicate ${what} id ${id}`);
    seen.add(id);
  }
  return seen;
}

/** Throws on the first malformed row, so a bad file never reaches the database. */
export function validateDataset(rawRestaurants: unknown, rawDishes: unknown): Dataset {
  const restaurants = z.array(RestaurantRow).parse(rawRestaurants);
  const dishes = z.array(DishRow).parse(rawDishes);
  const parents = unique(restaurants.map((r) => r.id), 'restaurant');
  unique(dishes.map((d) => d.id), 'dish');
  const perRestaurant = new Map<string, number>();
  for (const d of dishes) {
    if (!parents.has(d.restaurant_id)) throw new Error(`Dish ${d.id} has unknown restaurant ${d.restaurant_id}`);
    if (d.jain_friendly && d.veg_type !== 'veg') throw new Error(`Dish ${d.id} is Jain-friendly but not veg`);
    perRestaurant.set(d.restaurant_id, (perRestaurant.get(d.restaurant_id) ?? 0) + 1);
  }
  if (restaurants.length !== 120 || dishes.length !== 3000) {
    throw new Error(`Expected 120 restaurants and 3000 dishes, got ${restaurants.length} and ${dishes.length}`);
  }
  if (restaurants.some((r) => perRestaurant.get(r.id) !== 25)) throw new Error('Expected 25 dishes per restaurant');
  if (new Set(restaurants.map((r) => r.city)).size !== CITIES.length) throw new Error('Expected all six cities');
  return { restaurants, dishes };
}

export function loadDataset(dir = DATASET_DIR): Dataset {
  const read = (file: string): unknown => JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
  return validateDataset(read('restaurants.json'), read('dishes.json'));
}
