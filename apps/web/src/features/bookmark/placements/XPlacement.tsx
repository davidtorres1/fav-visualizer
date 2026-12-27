import { WebImage } from '../../../components/WebImage.tsx';
import type { PlacementOf } from './PlacementItem.tsx';

const MEDIA_LABELS = { photo: 'Photo', video: 'Video', gif: 'GIF' };

const postDateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'long', timeStyle: 'short' });

/** A post on X, to read without going there. */
export function XPlacement({ placement }: { placement: PlacementOf<'x'> }) {
  const { sourceName, url, authorHandle, authorName, postedAt, text, links, media } = placement;

  return (
    <li>
      <p className="panel-source">{sourceName}</p>
      <p>
        <bdi>{authorName}</bdi> (@{authorHandle}) ·{' '}
        <a href={url} target="_blank" rel="noreferrer">
          <time dateTime={postedAt}>{postDateFormat.format(new Date(postedAt))}</time>
        </a>
      </p>
      {text && <p className="post-text">{text}</p>}
      {links.length > 0 && (
        <ul className="post-links" aria-label="Links in the post">
          {links.map((linkUrl) => (
            <li key={linkUrl}>
              <a href={linkUrl} target="_blank" rel="noreferrer">
                {linkUrl}
              </a>
            </li>
          ))}
        </ul>
      )}
      {media.length > 0 && (
        <ul className="post-media" aria-label="Media in the post">
          {media.map(({ type, url: mediaUrl }, mediaIndex) => {
            const mediaLabel = media.length > 1 ? `${MEDIA_LABELS[type]} ${mediaIndex + 1}` : MEDIA_LABELS[type];

            return (
              <li key={mediaUrl}>
                <a href={mediaUrl} target="_blank" rel="noreferrer" aria-label={mediaLabel}>
                  {/* Only photos: the others would play, or are too large to load unasked. */}
                  <WebImage
                    className="post-photo"
                    url={type === 'photo' ? mediaUrl : undefined}
                    fallback={mediaLabel}
                  />
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
