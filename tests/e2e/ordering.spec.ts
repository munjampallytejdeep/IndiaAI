import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { serverEnv } from '../../playwright.config.ts';

const README_REQUEST = "Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian.";

async function signup(page: Page, options: { budget?: string; origin?: string } = {}) {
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
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('What would you like to eat?')).toBeVisible();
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
  await expect(page.getByText('How I did this').first()).toBeVisible();

  await say(page, 'Make it two');
  await expect(chat(page).getByText(/your limit is under ₹300/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm order' })).toHaveCount(0);

  await page.getByRole('complementary', { name: 'Cart' }).getByRole('button', { name: 'Preview order' }).click();
  await page.getByRole('button', { name: 'Confirm order' }).click();
  const order = page.getByRole('region', { name: 'Order status' });
  await expect(order.getByText(/Order ID/)).toBeVisible();
  await expect(page.getByRole('complementary').getByText('Your cart is empty')).toBeVisible();
  await expect(order.locator('[aria-current=step]')).toContainText('Accepted', { timeout: 25_000 });

  await page.reload();
  await expect(page.getByRole('region', { name: 'Order status' }).locator('[aria-current=step]')).toContainText('Accepted');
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
    await expect(order.locator('[aria-current=step]')).toContainText('Placed');
    server.kill();
    await expect(order.getByText('Reconnecting to live status…')).toBeVisible();
    await page.waitForTimeout(16_000); // The ACCEPTED step falls due while nothing is running.
    server = await boot();
    await expect(order.locator('[aria-current=step]')).toContainText('Accepted', { timeout: 15_000 });
    await expect(order.locator('.reached')).toHaveCount(2);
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
  await expect(page.locator('.world canvas')).toBeVisible();
  await guide.getByRole('button', { name: 'How it works' }).click();
  await expect(guide.getByText(/Tell me what you crave/)).toBeVisible();

  await say(page, 'mysore masala dosa');
  await expect(guide.getByText(/Press Confirm order/)).toBeVisible();
  await page.getByRole('complementary').getByRole('button', { name: /One more/ }).click();
  await expect(guide.getByText(/out of date/)).toBeVisible();
  await expect(guide.getByText(/Press Confirm order/)).toHaveCount(0);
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

test('stays usable when the browser cannot draw 3D', async ({ page }) => {
  await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await signup(page);
  await expect(page.locator('.world.flat')).toBeAttached();
  await say(page, 'mysore masala dosa');
  await expect(page.getByRole('region', { name: 'Genie guide' }).getByText(/Press Confirm order/)).toBeVisible();
});

test('tracks an order by its ID on the map', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await signup(page);
  await say(page, 'mysore masala dosa');
  await page.getByRole('button', { name: 'Confirm order' }).click();
  const trip = page.getByRole('region', { name: 'Live tracking' });
  const id = (await page.getByRole('region', { name: 'Order status' }).locator('code').textContent())!;
  await expect(trip.getByText(id)).toBeVisible();
  await expect(trip.getByText('1 Test Road, Bengaluru')).toBeVisible();
  await expect(trip.getByText(/^(\d+\.\d) of \1 km$/)).toBeVisible();
  await expect(page.locator('.pin.to')).toHaveText('Your address');

  await page.getByRole('button', { name: 'Full screen' }).click();
  await expect(page.locator('.stage.wide')).toBeVisible();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.stage.wide')).toHaveCount(0);

  await page.getByRole('button', { name: 'Close map' }).click();
  await expect(trip).toHaveCount(0);
  await page.getByRole('button', { name: 'Track on map' }).click();
  await expect(trip.getByText(id)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel order' }).click();
  await expect(trip.getByText('Cancelled')).toBeVisible();
});
