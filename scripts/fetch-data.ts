/** Download, verify and extract the official archive. Accepts a local zip path as an optional argument. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { DATASET_DIR, DATASET_SHA256, DATASET_URL, loadDataset, validateDataset } from '@twiggy/db';

const FILES = ['restaurants.json', 'dishes.json', 'intents.json'];

if (!process.argv[2] && FILES.every((f) => existsSync(path.join(DATASET_DIR, f)))) {
  const data = loadDataset();
  console.log(`Already present and valid: ${data.restaurants.length} restaurants, ${data.dishes.length} dishes.`);
  process.exit(0);
}

let zip: Uint8Array;
if (process.argv[2]) {
  zip = readFileSync(process.argv[2]);
} else {
  const res = await fetch(DATASET_URL, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Download failed with HTTP ${res.status}`);
  zip = new Uint8Array(await res.arrayBuffer());
}
const sha = createHash('sha256').update(zip).digest('hex');
if (sha !== DATASET_SHA256) throw new Error(`Checksum mismatch: expected ${DATASET_SHA256}, got ${sha}`);

const root = path.resolve(DATASET_DIR);
const entries = unzipSync(zip, {
  filter: (f) => {
    const target = path.resolve('data', f.name);
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error(`Archive path escapes the target: ${f.name}`);
    return FILES.includes(path.basename(f.name)) && f.originalSize < 5_000_000;
  },
});
const json = (name: string): unknown => {
  const bytes = entries[`twiggy_genie_v1/${name}`];
  if (!bytes) throw new Error(`Archive is missing ${name}`);
  return JSON.parse(strFromU8(bytes));
};
const data = validateDataset(json('restaurants.json'), json('dishes.json'));
const intents = json('intents.json');
if (!Array.isArray(intents) || intents.length !== 40) throw new Error('Expected 40 intents');

mkdirSync(root, { recursive: true });
for (const name of FILES) writeFileSync(path.join(root, name), entries[`twiggy_genie_v1/${name}`]!);
console.log(`Verified ${sha.slice(0, 12)}…: ${data.restaurants.length} restaurants (${data.restaurants.filter((r) => !r.is_open).length} closed), ${data.dishes.length} dishes, 40 intents.`);
