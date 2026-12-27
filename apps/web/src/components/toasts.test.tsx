import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ToastProvider, useShowToast } from './Toasts.tsx';

function ShowButton() {
  const showToast = useShowToast();

  return (
    <button
      type="button"
      onClick={() => {
        showToast({ text: 'Done.' });
      }}
    >
      Show
    </button>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const passTime = (elapsedMs: number) => {
  act(() => {
    vi.advanceTimersByTime(elapsedMs);
  });
};

test('hides after 10 s, but not while the mouse or the focus is on it', () => {
  render(
    <ToastProvider>
      <ShowButton />
    </ToastProvider>,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Show' }));

  passTime(9_000);

  const closeButton = screen.getByRole('button', { name: 'Dismiss' });

  fireEvent.mouseOver(screen.getByText('Done.').parentElement!);

  act(() => {
    closeButton.focus();
  });

  act(() => {
    closeButton.blur();
  });

  passTime(60_000);

  expect(screen.getByText('Done.')).toBeVisible();

  fireEvent.mouseLeave(screen.getByText('Done.').parentElement!);

  passTime(9_000);

  expect(screen.getByText('Done.')).toBeVisible();

  passTime(1_000);

  expect(screen.queryByText('Done.')).not.toBeInTheDocument();
});
