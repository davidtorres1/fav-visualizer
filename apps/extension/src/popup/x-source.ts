import type { RunMode } from '../sources/reader.ts';
import { sourceReaders } from '../sources/registry.ts';
import { storedSourceRun, type SourceRun } from '../sources/source-runs.ts';
import { createElement } from './create-element.ts';

const xPermissions = { origins: sourceReaders.x.hostPermissions };

/** Turns the X source on and off, and starts its runs. `startRun` returns what went wrong, or null. */
export function createXSource(startRun: (mode: RunMode) => Promise<string | null>) {
  const statusText = createElement('p');

  statusText.setAttribute('role', 'status');

  const errorText = createElement('p', { className: 'field-error' });

  errorText.setAttribute('role', 'alert');

  const createRunButton = (mode: RunMode, label: string) =>
    createElement(
      'button',
      {
        type: 'button',
        className: mode === 'new' ? 'button' : 'button button-quiet',
        onclick: () => {
          errorText.textContent = '';

          void startRun(mode).then((errorMessage) => {
            errorText.textContent = errorMessage ?? '';
          });
        },
      },
      label,
    );

  const runButtons = [createRunButton('new', 'Sync X'), createRunButton('full', 'Full X sync')];

  const turnOnButton = createElement(
    'button',
    {
      type: 'button',
      className: 'button',
      onclick: () => {
        errorText.textContent = '';

        // Right in the click: Chrome only asks the user then.
        void chrome.permissions.request(xPermissions).then(async (isAllowed) => {
          if (!isAllowed) {
            errorText.textContent = 'X stays off until you allow the extension to read x.com.';
          }

          await refresh();
        });
      },
    },
    'Turn on',
  );

  const turnOffButton = createElement(
    'button',
    {
      type: 'button',
      className: 'button button-quiet',
      onclick: () => {
        errorText.textContent = '';

        // The worker notices, and stops a run.
        void chrome.permissions.remove(xPermissions).then(refresh);
      },
    },
    'Turn off',
  );

  const offControls = createElement(
    'div',
    { className: 'source-controls' },
    createElement('p', {}, 'Read your bookmarks from x.com, from the account that’s signed in there.'),
    turnOnButton,
  );

  const onControls = createElement(
    'div',
    { className: 'source-controls' },
    createElement(
      'p',
      { className: 'hint' },
      'Sync X reads new posts. Full X sync reads the whole list, and finds what you removed on X.',
    ),
    createElement('div', { className: 'button-row' }, ...runButtons, turnOffButton),
  );

  const refresh = async () => {
    const [isAllowed, sourceRun] = await Promise.all([chrome.permissions.contains(xPermissions), storedSourceRun.get()]);

    // The button that had it is about to go.
    const hadFocus = document.activeElement === turnOnButton || document.activeElement === turnOffButton;

    const hasSwitched = onControls.hidden === isAllowed;

    offControls.hidden = isAllowed;
    onControls.hidden = !isAllowed;

    statusText.hidden = !isAllowed || sourceRun === null;
    statusText.textContent = isAllowed && sourceRun !== null ? describeRun(sourceRun) : '';

    for (const runButton of runButtons) {
      runButton.disabled = sourceRun?.state === 'running';
    }

    if (hadFocus && hasSwitched) {
      (isAllowed ? turnOffButton : turnOnButton).focus();
    }
  };

  return {
    element: createElement(
      'section',
      { className: 'source' },
      createElement('h2', {}, 'X bookmarks'),
      statusText,
      errorText,
      offControls,
      onControls,
    ),
    refresh,
  };
}

function describeRun(sourceRun: SourceRun): string {
  const { itemCount } = sourceRun;

  const readPosts = `${itemCount.toLocaleString()} ${itemCount === 1 ? 'post' : 'posts'}`;

  if (sourceRun.state === 'running') {
    return `Reading X in another tab… ${readPosts} so far. You can close this.`;
  }

  return sourceRun.isComplete
    ? `Done. Read ${readPosts}.`
    : `Not complete: stopped after ${readPosts}. ${sourceRun.problem ?? ''}`.trimEnd();
}
