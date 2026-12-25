import type { Db } from '@twiggy/db';

/**
 * Synthetic restaurant at the Bengaluru test address. Rated 0 so it never outranks real rows.
 * Each test file uses its own prefix because files run in parallel.
 */
export async function syntheticRestaurant(db: Db, prefix: string, prices: Record<string, number>) {
  const id = `${prefix}_R`;
  await db.restaurant.upsert({
    where: { id },
    update: { isOpen: true },
    create: {
      id, name: `Fixture ${prefix}`, city: 'Bengaluru', cuisine: 'Healthy', description: 'fixture', lat: 12.96801, lng: 77.5871,
      rating: 0, openHours: '10:00-23:00', isOpen: true, priceBand: 1,
    },
  });
  for (const [name, price] of Object.entries(prices)) {
    const dish = {
      restaurantId: id, name: `Fixture ${name}`, vegType: 'veg', jainFriendly: true, spiceLevel: 1, allergens: [], pricePaise: price * 100,
      prepMinutes: 10, rating: 0,
    };
    await db.dish.upsert({ where: { id: `${prefix}_${name}` }, update: dish, create: { id: `${prefix}_${name}`, ...dish } });
  }
  return id;
}
