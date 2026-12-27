import { Link, useLocation } from 'react-router';
import { scrollToTop } from '../../lib/scroll-to-top.ts';

export type SearchView = 'list' | 'cards';

const VIEWS: { view: SearchView; label: string; pathname: string }[] = [
  { view: 'list', label: 'List', pathname: '/' },
  { view: 'cards', label: 'Cards', pathname: '/cards' },
];

/** The same search the other way. */
export function ViewSwitch({ currentView }: { currentView: SearchView }) {
  const { search } = useLocation();

  return (
    <nav className="view-switch" aria-label="View">
      {VIEWS.map(({ view, label, pathname }) => (
        <Link
          key={view}
          to={{ pathname, search }}
          aria-current={view === currentView ? 'page' : undefined}
          // The same place in pixels would be at other bookmarks.
          onClick={scrollToTop}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
