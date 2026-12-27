import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';

const DEBOUNCE_MS = 150;

interface SearchBoxProps {
  /** What the URL says. */
  searchText: string;
  /** Changes with every navigation. */
  locationKey: string;
  /** Whether the last navigation was a search from this box. */
  isFromSearchBox: boolean;
  /** At every key, unlike `onSearch`. */
  onType: () => void;
  onSearch: (searchText: string) => void;
  /** The down arrow goes on to the results of `searchText`, which may still be on their way. */
  onMoveToResults: (searchText: string) => void;
}

/** Searches while typing, a moment after the last key. `/` brings the focus here from anywhere. */
export function SearchBox({
  searchText,
  locationKey,
  isFromSearchBox,
  onType,
  onSearch,
  onMoveToResults,
}: SearchBoxProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const [typedText, setTypedText] = useState(searchText);

  /** The search as this box last left it, which the URL may not say yet: the router takes a moment. */
  const [sentText, setSentText] = useState(searchText);

  const [knownLocationKey, setKnownLocationKey] = useState(locationKey);

  if (locationKey !== knownLocationKey) {
    setKnownLocationKey(locationKey);

    // From Back or a link. Our own changes must not replace what was typed since:
    // that loses letters, and breaks the input of Japanese and others.
    if (!isFromSearchBox && searchText !== sentText) {
      setSentText(searchText);

      setTypedText(searchText);
    }
  }

  const newSearchText = typedText.trim() ? typedText : '';

  const isSent = newSearchText === sentText;

  const sendSearch = useCallback(() => {
    setSentText(newSearchText);

    onSearch(newSearchText);
  }, [newSearchText, onSearch]);

  useEffect(() => {
    if (isSent) {
      return;
    }

    const debounceTimer = setTimeout(sendSearch, DEBOUNCE_MS);

    return () => {
      clearTimeout(debounceTimer);
    };
  }, [isSent, sendSearch]);

  useEffect(() => {
    const focusOnSlash = (keyEvent: globalThis.KeyboardEvent) => {
      const isTyping = keyEvent.target instanceof Element && keyEvent.target.closest('input, textarea, select, dialog');

      if (keyEvent.key === '/' && !isTyping && !keyEvent.ctrlKey && !keyEvent.metaKey && !keyEvent.altKey) {
        keyEvent.preventDefault();

        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };

    document.addEventListener('keydown', focusOnSlash);

    return () => {
      document.removeEventListener('keydown', focusOnSlash);
    };
  }, []);

  const moveOnArrow = (keyEvent: KeyboardEvent) => {
    if (keyEvent.key === 'ArrowDown' && !keyEvent.nativeEvent.isComposing) {
      keyEvent.preventDefault();

      if (!isSent) {
        sendSearch();
      }

      onMoveToResults(newSearchText);
    }
  };

  return (
    <search className="search-box">
      <input
        ref={inputRef}
        type="search"
        className="text-input"
        aria-label="Search your bookmarks"
        aria-keyshortcuts="/"
        placeholder="Search by title or address"
        autoComplete="off"
        spellCheck={false}
        maxLength={500}
        value={typedText}
        onChange={(changeEvent) => {
          setTypedText(changeEvent.target.value);

          onType();
        }}
        onKeyDown={moveOnArrow}
      />
      <kbd aria-hidden="true">/</kbd>
    </search>
  );
}
