import '../../styles/cards.css';
import { SearchPage } from '../search/SearchPage.tsx';
import { CardGrid } from './CardGrid.tsx';

/** The search as a visual grid. */
export function CardsPage() {
  return <SearchPage view="cards" ResultList={CardGrid} />;
}
