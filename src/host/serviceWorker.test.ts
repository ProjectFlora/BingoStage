import { describe, expect, it, vi } from 'vitest';
import { registerServiceWorker } from './serviceWorker';
import { LOG_PREFIX } from './windowMessaging';

const SCRIPT_URL = 'https://example.test/bingo/sw.js';

describe('registerServiceWorker', () => {
  it('registers the given script', async () => {
    const container = { register: vi.fn().mockResolvedValue({}) };
    const logger = { warn: vi.fn() };
    await registerServiceWorker({ container, scriptUrl: SCRIPT_URL, logger });
    expect(container.register).toHaveBeenCalledWith(SCRIPT_URL);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('logs and does nothing else without a service worker container', async () => {
    const logger = { warn: vi.fn() };
    await registerServiceWorker({ container: undefined, scriptUrl: SCRIPT_URL, logger });
    expect(logger.warn).toHaveBeenCalledWith(LOG_PREFIX, expect.stringContaining('unavailable'));
  });

  it('logs a failed registration instead of throwing', async () => {
    const error = new Error('SecurityError');
    const container = { register: vi.fn().mockRejectedValue(error) };
    const logger = { warn: vi.fn() };
    await expect(
      registerServiceWorker({ container, scriptUrl: SCRIPT_URL, logger }),
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(LOG_PREFIX, expect.any(String), error);
  });
});
