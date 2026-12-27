import type { BookmarkSummary } from '@fav/shared';
import type { CSSProperties } from 'react';
import { HealthBadge } from '../../components/HealthBadge.tsx';
import { SiteIcon } from '../../components/SiteIcon.tsx';
import { WebImage } from '../../components/WebImage.tsx';
import type { RowSelection } from '../search/BookmarkList.tsx';
import { TagLinks } from '../tags/TagLinks.tsx';

interface BookmarkCardProps {
  bookmark: BookmarkSummary;
  onSelectDomain: (domain: string) => void;
  onSelectTag: (tagId: string) => void;
  onOpenDetails: (bookmarkId: string) => void;
  selection: RowSelection | null;
}

export function BookmarkCard({ bookmark, onSelectDomain, onSelectTag, onOpenDetails, selection }: BookmarkCardProps) {
  const { id, url, title, domain, imageUrl, tags } = bookmark;

  const shownTitle = title.trim() || url;

  return (
    <li className="bookmark-card">
      <div className="card-preview">
        <WebImage className="card-image" url={imageUrl} fallback={<CoverPlaceholder domain={domain} />} />
      </div>
      {selection && (
        <input
          type="checkbox"
          className="bookmark-select card-select"
          aria-label={`Select ${shownTitle}`}
          checked={selection.selectedIds.includes(id)}
          onChange={() => {
            selection.toggle(id);
          }}
        />
      )}
      <div className="card-text">
        <a className="bookmark-title" href={url} target="_blank" rel="noreferrer">
          {shownTitle}
        </a>
        {tags.length > 0 && (
          <p className="card-tags">
            <TagLinks tags={tags} onSelectTag={onSelectTag} />
          </p>
        )}
        <HealthBadge bookmark={bookmark} />
        <div className="card-site">
          <SiteIcon bookmark={bookmark} />
          <button
            type="button"
            className="bookmark-domain"
            title={`Only show ${domain}`}
            onClick={() => {
              onSelectDomain(domain);
            }}
          >
            {domain}
          </button>
          <button
            type="button"
            className="bookmark-more"
            aria-label={`Details of ${shownTitle}`}
            onClick={() => {
              onOpenDetails(id);
            }}
          >
            Details
          </button>
        </div>
      </div>
    </li>
  );
}

/** Like a cloth-bound book without a jacket: each site has its own color, always the same. */
function CoverPlaceholder({ domain }: { domain: string }) {
  return (
    <div
      className="card-placeholder"
      data-testid="card-placeholder"
      aria-hidden="true"
      style={{ '--cover-hue': hueOf(domain) } as CSSProperties}
    >
      {domain}
    </div>
  );
}

function hueOf(domain: string): number {
  return [...domain].reduce((hueSoFar, letter) => (hueSoFar * 31 + letter.codePointAt(0)!) % 360, 0);
}
