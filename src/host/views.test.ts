import { describe, expect, it } from 'vitest';
import { viewFromSearch } from './views';

describe('viewFromSearch', () => {
  it.each([
    ['?view=projection', 'projection'],
    ['?lang=ja&view=projection', 'projection'],
    ['', 'operator'],
    ['?view=operator', 'operator'],
    ['?view=Projection', 'operator'],
  ])('%s shows the %s view', (search, view) => {
    expect(viewFromSearch(search)).toBe(view);
  });
});
