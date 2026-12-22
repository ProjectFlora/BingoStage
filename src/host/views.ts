/** The query value (`?view=…`) that selects the projection view. */
export const PROJECTION_VIEW = 'projection';

/** Which view a page shows, from its query string (`location.search`). */
export function viewFromSearch(search: string): 'operator' | 'projection' {
  return new URLSearchParams(search).get('view') === PROJECTION_VIEW ? 'projection' : 'operator';
}
