import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { serverEnv } from '../../playwright.config.ts';

const README_REQUEST = "Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian.";

async function signup(page: Page, options: { budget?: string; origin?: string; tour?: boolean } = {}) {
  await page.goto(options.origin ?? '/');
  await page.getByRole('button', { name: /Create an account/ }).click();
  await page.getByLabel('Email').fill(`${randomUUID()}@example.com`);
  await page.getByLabel(/^Password/).fill('a long test password');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByLabel('Delivery address').fill('1 Test Road, Bengaluru');
  await expect(page.getByText(/measured from central Bengaluru/)).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByLabel('peanut').check();
  if (options.budget) await page.getByLabel(/Usual budget/).fill(options.budget);
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('You confirm every order', {exact:true})).toBeVisible();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('What would you like to eat?')).toBeVisible();
  if (!options.tour) await page.getByRole('button', { name: 'Skip' }).click();
}
async function say(page: Page, text: string) {
  await page.getByLabel('Message to Genie').fill(text);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByLabel('Message to Genie')).toHaveValue('');
}
/** Messages only, not the screen-reader status region that repeats the latest one. */
const chat = (page: Page) => page.getByRole('region', { name: 'Chat with Genie' }).getByRole('article');

test('orders through the README conversation and shows live status', async ({ page }) => {
  await signup(page);
  await expect(page.getByLabel('Your preferences').getByText('No peanut')).toBeVisible();
  await say(page, README_REQUEST);
  const preview = page.getByRole('region', { name: 'Order preview' });
  await expect(preview.getByRole('button', { name: 'Confirm order' })).toBeVisible();
  // What Genie did is written down as it happens.
  await expect(chat(page).getByText('Searching restaurants')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Order progress' }).getByRole('status')).toHaveText('Your turn');
  await say(page, 'Make it two');
  await expect(chat(page).getByText(/your limit is under ₹300/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm order' })).toHaveCount(0);

  await page.getByRole('complementary', { name: 'Cart' }).getByRole('button', { name: 'Review order' }).click();
  await page.getByRole('button', { name: 'Confirm order' }).click();
  const order = page.getByRole('region', { name: 'Order status' });
  await expect(order.locator('code')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Cart' })).toHaveCount(0);
  await expect(order.getByTestId('order-status')).toContainText('Accepted', { timeout: 25_000 });

  await page.reload();
  await expect(page.getByRole('region', { name: 'Order status' }).getByTestId('order-status')).toContainText('Accepted');
});

test('order history survives a server restart without duplicates', async ({ page }) => {
  const port = 3101;
  const origin = `http://localhost:${port}`;
  const boot = async (): Promise<ChildProcess> => {
    const child = spawn(process.execPath, ['apps/server/dist/index.js'], { env: { ...process.env, ...serverEnv(port) }, stdio: 'ignore' });
    await expect.poll(() => fetch(`${origin}/readyz`).then((r) => r.status, () => 0), { timeout: 15_000 }).toBe(200);
    return child;
  };
  let server = await boot();
  try {
    await signup(page, { origin });
    await say(page, 'mysore masala dosa');
    await page.getByRole('button', { name: 'Confirm order' }).click();
    const order = page.getByRole('region', { name: 'Order status' });
    await expect(order.getByTestId('order-status')).toContainText('Placed');
    server.kill();
    await expect(order.getByText('Reconnecting to live status…')).toBeVisible();
    await page.waitForTimeout(16_000); // The ACCEPTED step falls due while nothing is running.
    server = await boot();
    await expect(order.getByTestId('order-status')).toContainText('Accepted', { timeout: 15_000 });
    await expect(page.getByRole('region', { name: 'Live tracking' }).locator('.past')).toHaveCount(2);
  } finally {
    server.kill();
  }
});

test('sign-up waits for a slow city list instead of failing', async ({ page }) => {
  await page.route('**/api/meta', async (route) => {
    await new Promise((r) => setTimeout(r, 2500));
    await route.continue();
  });
  await signup(page);
});

test('slow history never replaces a conversation in progress', async ({ page }) => {
  await page.route('**/api/chat/latest', async (route) => {
    const response = await route.fetch();
    await new Promise((r) => setTimeout(r, 2500));
    await route.fulfill({ response });
  });
  await signup(page);
  await say(page, 'mysore masala dosa');
  await expect(page.getByRole('button', { name: 'Confirm order' })).toBeVisible();
  await page.waitForTimeout(3000);
  await expect(page.getByRole('button', { name: 'Confirm order' })).toBeVisible();
});

test('a cart edit outside chat retires the preview', async ({ page }) => {
  await signup(page, { budget: '1500' });
  await say(page, 'mysore masala dosa');
  await expect(page.getByRole('button', { name: 'Confirm order' })).toBeVisible();
  await page.getByRole('complementary').getByRole('button', { name: /One more/ }).click();
  await expect(page.getByText('Your cart changed after this preview.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm order' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Get a new preview' }).click();
  await expect(page.getByRole('button', { name: 'Confirm order' })).toBeVisible();
});

test('fills one cart with several dishes from the menu', async ({ page }) => {
  await signup(page);
  await page.getByRole('button', { name: 'Browse menu' }).first().click();
  const menu = page.getByRole('dialog', { name: 'Choose a restaurant' });
  await menu.getByLabel('Search dishes').fill('masala dosa');
  await menu.getByRole('button', { name: /Sweet Corner 85/ }).click();
  const dishes = page.getByRole('dialog', { name: 'Sweet Corner 85' });
  await expect(dishes.getByText(/hidden because of your diet or allergies/)).toBeVisible();
  await dishes.getByRole('button', { name: 'Add Masala Dosa', exact: true }).click();
  await expect(dishes.getByRole('status')).toHaveText('1 item, ₹272');
  // The second dish passes the ₹500 limit, so the customer decides.
  await dishes.getByRole('button', { name: 'Add Idli Sambar', exact: true }).click();
  await expect(dishes.getByText('That makes ₹681, over your ₹500 limit.')).toBeVisible();
  await expect(dishes.getByRole('status')).toHaveText('1 item, ₹272');
  await dishes.getByRole('button', { name: 'Raise limit to ₹700' }).click();
  await expect(dishes.getByRole('status')).toHaveText('2 items, ₹681');
  await dishes.getByRole('button', { name: 'Review order' }).click();

  const bill = page.getByRole('region', { name: 'Order preview' });
  await expect(bill.getByText('1 × Masala Dosa')).toBeVisible();
  await expect(bill.getByText('1 × Idli Sambar')).toBeVisible();
  await bill.getByRole('button', { name: 'Confirm order' }).click();
  await expect(page.getByRole('region', { name: 'Order status' }).getByText('1 × Masala Dosa, 1 × Idli Sambar')).toBeVisible();
});

test('orders three dishes from three restaurants with one confirmation', async ({ page }) => {
  await signup(page);
  await page.getByRole('button', { name: 'Browse menu' }).first().click();
  const menu = page.locator('dialog.menu');
  for (const [i, dish] of ['masala dosa', 'veg manchurian', 'gulab jamun'].entries()) {
    await menu.getByLabel('Search dishes').fill(dish);
    const found = menu.locator('.found').first();
    await expect(found.locator('.dishes strong').first()).toContainText(new RegExp(dish, 'i'));
    await found.locator('.add').first().click();
    await expect(menu.locator('footer')).toContainText(`${i + 1} item`);
  }
  await menu.getByRole('button', { name: 'Review order' }).click();
  const cart = page.getByRole('complementary', { name: 'Cart' });
  await expect(cart.locator('.from')).toHaveCount(3);
  const total = (await cart.getByTestId('cart-total').textContent())!;
  const bill = page.getByRole('region', { name: 'Order preview' });
  await expect(bill.getByRole('heading', { name: 'Your 3 orders' })).toBeVisible();
  await expect(bill.locator('.grand')).toContainText(total);
  await expect(page.getByRole('region', { name: 'Order status' })).toHaveCount(0);
  await bill.getByRole('button', { name: 'Confirm 3 orders' }).click();
  await expect(page.getByRole('region', { name: 'Order status' })).toHaveCount(3);

  // The map follows one order at a time and can switch to any of them.
  const switcher = page.getByRole('group', { name: 'Your orders' });
  await expect(switcher.getByRole('button')).toHaveCount(3);
  const trip = page.getByRole('region', { name: 'Live tracking' }).locator('code');
  const before = await trip.textContent();
  await switcher.getByRole('button', { pressed: false }).first().click();
  await expect(trip).not.toHaveText(before!);
});

test('lists every restaurant in the city whatever the budget and whatever is in the cart', async ({ page }) => {
  await signup(page, { budget: '150' });
  const { restaurants } = (await (await page.request.get('/api/restaurants?limit=50&max_total=100000')).json()) as { restaurants: { is_open: boolean }[] };
  expect(restaurants.length).toBeGreaterThanOrEqual(18);

  await say(page, 'gulab jamun');
  await expect(page.getByRole('region', { name: 'Order preview' })).toBeVisible();
  await page.getByRole('complementary', { name: 'Cart' }).getByRole('button', { name: 'Add more dishes' }).click();
  await expect(page.locator('.menu .places button')).toHaveCount(restaurants.length);
  await expect(page.locator('.menu .places button:enabled')).toHaveCount(restaurants.filter((r) => r.is_open).length);
});

test('the page lines up in a conversation', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await signup(page);
  const box = async (s: string) => (await page.locator(s).boundingBox())!;
  const check = async () => {
    const [chat_, cart, brand] = [await box('.chat'), await box('aside'), await box('.brand')];
    expect(cart.y).toBeCloseTo(chat_.y, 0);
    expect(brand.x).toBeCloseTo(chat_.x, 0);
    expect(cart.x - (chat_.x + chat_.width)).toBeCloseTo(24, 0);
    return [chat_, cart] as const;
  };
  await say(page, 'mysore masala dosa');
  await expect(page.getByRole('button', { name: 'Confirm order' })).toBeVisible();
  const [chat_, cart] = await check();
  expect(cart.y + cart.height).toBeCloseTo(chat_.y + chat_.height, 0);
});

test('an idle bill never orders without explicit confirmation', async ({ page }) => {
  await signup(page);
  await say(page, 'mysore masala dosa');
  const confirm = page.getByRole('button', { name: 'Confirm order' });
  await expect(confirm).toBeVisible();
  await page.waitForTimeout(7000);
  await expect(page.getByRole('region', { name: 'Order status' })).toHaveCount(0);
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByRole('region', { name: 'Order status' })).toBeVisible();
});

test('Genie shows a new customer around, and again when asked', async ({ page }) => {
  await signup(page, { tour: true });
  const tour = page.locator('dialog.tour');
  await expect(tour.getByRole('heading')).toHaveText('Namaste, I am Genie');
  await tour.getByRole('button', { name: 'Show me' }).click();
  for (const title of ['Talk to me here', 'See what is happening', 'Review before ordering', 'Your rules']) {
    await expect(tour.getByRole('heading')).toHaveText(title);
    // The card never covers the part it explains.
    await page.waitForTimeout(300);
    const [spot, card] = [(await tour.locator('.spot').boundingBox())!, (await tour.locator('.tour-card').boundingBox())!];
    expect(card.y >= spot.y + spot.height || card.y + card.height <= spot.y || card.x >= spot.x + spot.width || card.x + card.width <= spot.x).toBe(true);
    await tour.getByRole('button', { name: 'Next' }).click();
  }
  await tour.getByRole('button', { name: "Let's order" }).click();
  await expect(tour).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('What would you like to eat?')).toBeVisible();
  await expect(tour).toHaveCount(0);
  await page.getByRole('button', { name: 'Tour' }).click();
  await page.keyboard.press('Escape');
  await expect(tour).toHaveCount(0);
});

test('three taps with Genie lead to the bill, and the progress line follows the order to the door', async ({ page }) => {
  await signup(page);
  const ask = page.getByRole('region', { name: 'Genie asks' });
  const now = page.getByRole('region', { name: 'Order progress' });
  await ask.getByRole('button', { name: 'Spicy' }).click();
  await ask.getByRole('button', { name: 'Under ₹300' }).click();
  await expect(ask.getByText('Something spicy under ₹300')).toBeVisible();
  await ask.getByRole('button', { name: 'Within 30 minutes' }).click();
  await expect(chat(page).getByText('Something spicy under ₹300 that arrives in 30 minutes')).toBeVisible();
  await expect(now).toContainText('Confirm the bill');
  await page.getByRole('button', { name: 'Confirm order' }).click();
  await expect(now.getByRole('status')).toHaveText('Order sent');
  await expect(now.locator('[aria-current]')).toContainText('Order');
  await expect(now.getByRole('status')).toHaveText('Order accepted', { timeout: 25_000 });
});

test('every first answer finds food, and every photo is credited', async ({ page }) => {
  await signup(page);
  for (const taste of ['Mild', 'Sweet', 'South Indian', 'Chinese', 'North Indian']) {
    const ask = page.getByRole('region', { name: 'Genie asks' });
    await ask.getByRole('button', { name: taste, exact: true }).click();
    await ask.getByRole('button', { name: /My usual/ }).click();
    await ask.getByRole('button', { name: 'No hurry' }).click();
    await expect(page.getByRole('region', { name: 'Order preview' })).toBeVisible();
    await page.getByRole('complementary', { name: 'Cart' }).getByRole('button', { name: 'Clear cart' }).click();
    await expect(page.getByText('Your cart is empty.', { exact: false }).first()).toBeVisible();
    await page.getByRole('button', { name: 'New chat' }).click();
  }
  await page.getByRole('button', { name: 'Photo and map credits' }).click();
  await expect(page.getByRole('dialog', { name: 'Photo and map credits' }).getByRole('listitem')).toHaveCount(50);
});
test('asks twice above 2,000', async ({ page }) => {
  await signup(page, { budget: '9000' });
  await say(page, 'order 20 mysore masala dosa');
  await page.getByRole('button', { name: 'Confirm order' }).click();
  await expect(page.getByRole('heading', { name: 'Second confirmation' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Order status' })).toHaveCount(0);
  await page.getByRole('button', { name: /Yes, place order for/ }).click();
  await expect(page.getByRole('region', { name: 'Order status' })).toBeVisible();
});

test('works on a phone with a cart drawer and keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await signup(page);
  const [brand, out] = [(await page.locator('.brand').boundingBox())!, (await page.getByRole('button', { name: 'Log out' }).boundingBox())!];
  expect(brand.y).toBeGreaterThanOrEqual(0);
  expect(Math.abs(brand.y + brand.height / 2 - out.y - out.height / 2)).toBeLessThan(6);
  await page.getByLabel('Message to Genie').fill('mysore masala dosa');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Order preview' })).toBeVisible();
  const open = page.getByRole('button', { name: /^Cart, 1 item/ });
  await open.focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: 'Your cart' });
  await expect(drawer.getByTestId('cart-total')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(open).toBeFocused();
  // Real taps, because the 3D scene lies behind these buttons.
  await open.click();
  await drawer.getByRole('button', { name: 'Sweet Corner 85' }).click();
  await expect(page.getByRole('dialog', { name: 'Sweet Corner 85' })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Choose a restaurant' })).toBeVisible();
});

test('says so when offline and recovers', async ({ page, context }) => {
  await signup(page);
  await context.setOffline(true);
  await expect(page.getByText('You are offline.')).toBeVisible();
  await context.setOffline(false);
  await say(page, 'something nice');
  await expect(chat(page).getByText(/What are you in the mood for/)).toBeVisible();
});

test('the guide explains each step and never points at a bill that cannot be used', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await signup(page, { budget: '1500' });
  const guide = page.getByRole('region', { name: 'Genie guide' });
  await expect(page.locator('.home canvas')).toBeVisible();

  await say(page, 'mysore masala dosa');
  await expect(guide.getByText(/press Confirm order/)).toBeVisible();
  await page.getByRole('complementary').getByRole('button', { name: /One more/ }).click();
  await expect(guide.getByText(/out of date/)).toBeVisible();
  await expect(guide.getByText(/press Confirm order/)).toHaveCount(0);
});

test('speech fills the message box and never sends or approves', async ({ page }) => {
  await page.addInitScript(() => {
    class FakeRecognition {
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() { setTimeout(() => { this.onresult?.({ results: [[{ transcript: 'yes' }]] }); this.onend?.(); }, 200); }
      stop() { this.onend?.(); }
      abort() { this.onend?.(); }
    }
    Object.assign(window, { SpeechRecognition: FakeRecognition });
  });
  await signup(page);
  await say(page, 'mysore masala dosa');
  await expect(page.getByRole('button', { name: 'Confirm order' })).toBeVisible();
  await page.getByRole('button', { name: 'Speak instead of typing' }).click();
  await expect(page.getByLabel('Message to Genie')).toHaveValue('yes');
  await page.waitForTimeout(1500);
  await expect(page.getByRole('region', { name: 'Order status' })).toHaveCount(0);
  await expect(chat(page)).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Confirm order' })).toBeVisible();
});

test('Genie is there at every step, answers a tap, and a tap never orders anything', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await page.getByLabel(/^Password/).fill('something typed');
  await page.getByRole('button', { name: 'Show what I typed' }).click();
  await expect(page.getByLabel(/^Password/)).toHaveAttribute('type', 'text');
  await expect(page.locator('.auth-side .canvas.ready canvas')).toBeVisible({ timeout: 20_000 });
  await signup(page);
  await expect(page.locator('.chat.home .canvas.ready canvas')).toBeVisible();

  await page.getByRole('button', { name: 'Browse menu' }).click();
  await expect(page.locator('dialog[open] .canvas.ready canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  await say(page, 'mysore masala dosa');
  await expect(page.getByRole('button', { name: 'Confirm order' })).toBeVisible();
  const guide = page.getByRole('region', { name: 'Genie guide' });
  await expect(guide.locator('.canvas.ready canvas')).toBeVisible();
  await guide.getByRole('button', { name: 'Wave to Genie' }).click();
  await expect(guide.getByText(/Tell me a taste/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Order status' })).toHaveCount(0);
  await expect(page.locator('canvas')).toHaveCount(1);
});

test('stays usable when the browser cannot draw 3D', async ({ page }) => {
  await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await signup(page);
  await expect(page.locator('.home .flat')).toBeAttached();
  await say(page, 'mysore masala dosa');
  await page.getByRole('button', { name: 'Confirm order' }).click();
  await expect(page.locator('.map.flat')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Live tracking' })).toBeVisible();
});

test('refuses an address outside the chosen city at sign-up and in preferences', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Create an account/ }).click();
  await page.getByLabel('Email').fill(`${randomUUID()}@example.com`);
  await page.getByLabel(/^Password/).fill('a long test password');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('radio', { name: 'Hyderabad' }).check();
  await page.getByLabel('Delivery address').fill('12 Hill Road, Bandra West, Mumbai 400050');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('alert')).toContainText('This address is in Mumbai, but your city is Hyderabad.');
  await expect(page.getByRole('heading', { name: 'Where should we deliver?' })).toBeVisible();

  await signup(page);
  await page.getByRole('button', { name: 'Change' }).click();
  const form = page.getByRole('dialog', { name: 'Your preferences' });
  await form.getByRole('radio', { name: 'Hyderabad' }).check();
  await expect(form.getByRole('alert')).toContainText('This address is in Bengaluru, but your city is Hyderabad.');
  await form.getByRole('button', { name: 'Save preferences' }).click();
  await expect(form).toBeVisible();
  await form.getByLabel('Delivery address').fill('9 Lake Road, Madhapur, Hyderabad');
  await form.getByRole('button', { name: 'Save preferences' }).click();
  await expect(form).toBeHidden();
  await say(page, 'veg biryani');
  await expect(page.getByRole('group', { name: 'Your preferences' })).toContainText('Hyderabad');
});

test('an account saved with an address in another city is told to fix it, and the bill shows where the order goes', async ({ page }) => {
  await signup(page);
  let old = true;
  await page.route('**/api/profile', async (route) => {
    if (route.request().method() !== 'GET' || !old) return route.continue();
    const res = await route.fetch();
    const body = (await res.json()) as { profile: object };
    await route.fulfill({ response: res, json: { ...body, profile: { ...body.profile, address: '12 Hill Road, Mumbai' } } });
  });
  await page.reload();
  const warning = page.getByRole('alert').filter({ hasText: 'Nothing can be ordered until this is fixed' });
  await expect(warning).toContainText('This address is in Mumbai, but your city is Bengaluru.');
  await warning.getByRole('button', { name: 'Fix address' }).click();
  const form = page.getByRole('dialog', { name: 'Your preferences' });
  await form.getByLabel('Delivery address').fill('7 Lake Road, Koramangala, Bengaluru');
  await form.getByRole('button', { name: 'Save preferences' }).click();
  await expect(warning).toBeHidden();
  old = false;
  await say(page, README_REQUEST);
  await expect(page.getByRole('region', { name: 'Order preview' })).toContainText('Delivers to 7 Lake Road, Koramangala, Bengaluru');
});

test('tracks an order by its ID on the map', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await signup(page);
  await say(page, 'mysore masala dosa');
  await page.getByRole('button', { name: 'Confirm order' }).click();
  const trip = page.getByRole('region', { name: 'Live tracking' });
  const id = (await page.getByRole('region', { name: 'Order status' }).locator('code').textContent())!;
  await expect(trip.getByText(id)).toBeVisible();
  await expect(trip.getByText(/^\d+\.\d km away$/)).toBeVisible();
  await expect(page.locator('.pin.to')).toHaveText('Your address');

  await page.getByRole('button', { name: 'Full screen' }).click();
  await expect(page.locator('.tracker.wide')).toBeVisible();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.tracker.wide')).toHaveCount(0);

  await page.getByRole('button', { name: 'Close map' }).click();
  await expect(trip).toHaveCount(0);
  await page.getByRole('button', { name: 'Track on map' }).click();
  await expect(trip.getByText(id)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel order' }).click();
  await expect(trip.getByText('Cancelled')).toBeVisible();
});


test('asks for payment when the food arrives, and never before', async ({ page }) => {
  await signup(page);
  await say(page, 'mysore masala dosa');
  await expect(page.getByRole('region', { name: 'Order preview' })).toContainText('Pay on arrival');
  await page.getByRole('button', { name: 'Confirm order' }).click();
  const card = page.getByRole('region', { name: 'Order status' });
  await expect(card).toBeVisible();
  await expect(page.getByRole('button', { name: /^Pay/ })).toHaveCount(0);

  // Move this one order's clock past the delivery time.
  const id = (await card.locator('code').getAttribute('title'))!;
  const db = new pg.Client({ connectionString: serverEnv(0).DATABASE_URL });
  await db.connect();
  await db.query(`UPDATE orders SET created_at = created_at - interval '140 seconds', next_transition_at = next_transition_at - interval '140 seconds' WHERE id = $1`, [id]);
  await db.end();

  const pay = page.locator('dialog.pay');
  await expect(pay.getByRole('heading')).toHaveText('Your food is here', { timeout: 25_000 });
  await page.keyboard.press('Escape');
  await expect(pay).toBeHidden();
  await expect(page.getByRole('region', { name: 'Order progress' })).toContainText('Pay ₹272');
  await card.getByRole('button', { name: 'Pay ₹272' }).click();
  await pay.getByRole('radio', { name: /Cash/ }).check();
  await pay.getByRole('button', { name: 'I paid ₹272 in cash' }).click();
  await expect(pay.getByRole('heading')).toHaveText('Paid ₹272');
  await pay.getByRole('button', { name: 'Done' }).click();
  await expect(card).toContainText(/Paid by cash, receipt TG-/);

  await page.reload();
  await expect(card).toContainText(/Paid by cash, receipt TG-/);
  await expect(pay).toBeHidden();
});

test('a conversation saved before payment existed still opens', async ({ page }) => {
  const crashes: string[] = [];
  page.on('pageerror', (e) => crashes.push(e.message));
  await signup(page);
  await say(page, 'mysore masala dosa');
  await page.getByRole('button', { name: 'Confirm order' }).click();
  await expect(page.getByRole('region', { name: 'Order status' })).toBeVisible();
  // Saved conversations keep each order as it looked on that day.
  await page.route('**/api/chat/latest', async (route) => {
    const response = await route.fetch();
    const saved = JSON.stringify(await response.json(), (key, value: unknown) => (key === 'payment' ? undefined : value));
    await route.fulfill({ response, body: saved });
  });
  await page.reload();
  await expect(page.getByRole('region', { name: 'Order status' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Order progress' })).toBeVisible();
  expect(crashes).toEqual([]);
});

test('lite mode keeps checkout and tracking without 3D downloads', async ({ page }) => {
  const heavy: string[] = [];
  page.on('request', (r) => { if (/\.(gltf|bin|hdr)$/.test(r.url())) heavy.push(r.url()); });
  await signup(page, { origin: '/?lite=1' });
  await say(page, 'mysore masala dosa');
  await page.getByRole('button', { name: 'Confirm order' }).click();
  await expect(page.getByText(/Lite mode · Live status/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Live tracking' })).toBeVisible();
  expect(heavy).toEqual([]);
});
