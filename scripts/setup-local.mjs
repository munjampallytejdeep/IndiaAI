// Creates a local-only demo configuration. Never overwrite an existing key or print it.
import { randomBytes } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

mkdirSync('data', { recursive: true });
if (existsSync('.env')) {
  console.log('Keeping existing .env. Check APP_SECRET and GENIE_PROVIDER in your editor.');
} else {
  const template = readFileSync('.env.example', 'utf8');
  const local = template
    .replace(/^APP_SECRET=$/m, 'APP_SECRET=' + randomBytes(32).toString('hex'))
    .replace(/^GENIE_PROVIDER=gemini$/m, 'GENIE_PROVIDER=scripted');
  if (!/^APP_SECRET=[a-f0-9]{64}$/m.test(local) || !/^GENIE_PROVIDER=scripted$/m.test(local)) {
    throw new Error('Unexpected .env.example. Check the template before creating .env.');
  }
  writeFileSync('.env', local, { flag: 'wx', mode: 0o600 });
  console.log('Created .env for a local scripted demo. Use Gemini for the live evaluation.');
}
