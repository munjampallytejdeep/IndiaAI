import type { Logger } from 'pino';
import type { Commerce } from '@twiggy/commerce';

/** Polls persisted due times, so overdue orders resume after a restart. */
export function startSimulator(commerce: Commerce, log: Logger, intervalMs = 1000): () => Promise<void> {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();
  const tick = async () => {
    try {
      while (!stopped && (await commerce.advanceOrders()) > 0);
    } catch (e) {
      log.error({ message: e instanceof Error ? e.message : 'unknown' }, 'order simulator tick failed');
    }
    if (!stopped) timer = setTimeout(() => { running = tick(); }, intervalMs);
  };
  running = tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  };
}
