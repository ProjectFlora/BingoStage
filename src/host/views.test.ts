import { describe, expect, it } from 'vitest';
import { viewFromSearch } from './views';

describe('viewFromSearch', () => {
  it.each([
    ['?view=projection', 'projection'],
    ['?lang=ja&view=projection', 'projection'],
    ['?view=single', 'single'],
    ['?lang=ja&view=single', 'single'],
    ['', 'operator'],
    ['?view=operator', 'operator'],
    ['?view=Projection', 'operator'],
    ['?view=Single', 'operator'],
    ['?view=preview', 'preview'],
    ['?lang=ja&view=preview', 'preview'],
    ['?view=Preview', 'operator'],
  ])('%s shows the %s view', (search, view) => {
    expect(viewFromSearch(search)).toBe(view);
  });
});
