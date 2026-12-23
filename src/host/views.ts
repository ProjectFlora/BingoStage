/** The query value (`?view=…`) that selects the projection view. */
export const PROJECTION_VIEW = 'projection';

/** The query value (`?view=…`) that selects the single-screen view. */
export const SINGLE_VIEW = 'single';

/**
 * The query value (`?view=…`) that selects the projection preview: the projection view inside the
 * operator screen's preview frame, driven by its parent window.
 */
export const PREVIEW_VIEW = 'preview';

/** Which view a page shows, from its query string (`location.search`). */
export function viewFromSearch(search: string): 'operator' | 'projection' | 'single' | 'preview' {
  const view = new URLSearchParams(search).get('view');
  switch (view) {
    case PROJECTION_VIEW:
      return 'projection';
    case SINGLE_VIEW:
      return 'single';
    case PREVIEW_VIEW:
      return 'preview';
    default:
      return 'operator';
  }
}
