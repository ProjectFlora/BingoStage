/** The query value (`?view=…`) that selects the projection view. */
export const PROJECTION_VIEW = 'projection';

/** The query value (`?view=…`) that selects the single-screen view. */
export const SINGLE_VIEW = 'single';

/** Which view a page shows, from its query string (`location.search`). */
export function viewFromSearch(search: string): 'operator' | 'projection' | 'single' {
  const view = new URLSearchParams(search).get('view');
  if (view === PROJECTION_VIEW) {
    return 'projection';
  }
  return view === SINGLE_VIEW ? 'single' : 'operator';
}
