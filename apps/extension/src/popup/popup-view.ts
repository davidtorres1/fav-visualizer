import { DeviceName } from '@fav/shared';
import { Value } from 'typebox/value';
import { askWorker, type PopupRequest } from '../messages.ts';
import { recentConnectError, remainingConnectMs, storedConnectAttempt } from '../pairing/connect-attempt.ts';
import { BROWSER_NAMES, detectBrowser } from '../pairing/detect-browser.ts';
import { storedSourceRun } from '../sources/source-runs.ts';
import { storedPairing } from '../storage/pairing.ts';
import { storedSyncStatus } from '../storage/sync-state.ts';
import { createElement } from './create-element.ts';
import { createXSource } from './x-source.ts';

interface PopupView {
  elements: HTMLElement[];
  /** Shows what changed in storage, keeping the focus and what the user typed. */
  refresh: () => Promise<void>;
}

const FOLLOWED_KEYS = [storedPairing, storedSyncStatus, storedConnectAttempt, storedSourceRun].map(
  ({ storageKey }) => storageKey,
);

/** Shows the state of the connection in `popupRoot`, and follows its changes. */
export async function startPopup(popupRoot: HTMLElement): Promise<void> {
  let shownStatus: string | undefined;

  let shownView: PopupView | undefined;

  const showCurrentState = async () => {
    const { status } = await storedPairing.get();

    if (status === shownStatus) {
      await shownView?.refresh();

      return;
    }

    shownStatus = status;

    const newView = status === 'paired' ? createConnectedView() : createConnectView({ wasRevoked: status === 'revoked' });

    shownView = newView;

    // Before it's on screen, so that nothing flashes.
    await newView.refresh();

    // Unless the state changed again meanwhile.
    if (shownView === newView) {
      popupRoot.replaceChildren(...newView.elements);

      popupRoot.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
  };

  chrome.storage.onChanged.addListener((changes) => {
    if (FOLLOWED_KEYS.some((storageKey) => storageKey in changes)) {
      void showCurrentState();
    }
  });

  // Also changed in Chrome's own settings.
  for (const permissionEvent of [chrome.permissions.onAdded, chrome.permissions.onRemoved]) {
    permissionEvent.addListener(() => void showCurrentState());
  }

  await showCurrentState();
}

function createConnectView({ wasRevoked }: { wasRevoked: boolean }): PopupView {
  const codeInput = createElement('input', {
    id: 'code',
    name: 'code',
    className: 'text-input code-input',
    placeholder: 'ABCD-2345',
    autocomplete: 'off',
    spellcheck: false,
    maxLength: 32,
  });

  codeInput.dataset.autofocus = '';

  const nameInput = createElement('input', {
    id: 'name',
    name: 'name',
    className: 'text-input',
    value: BROWSER_NAMES[detectBrowser()],
    maxLength: 100,
  });

  const errorText = createElement('p', { id: 'error', className: 'field-error' });

  errorText.setAttribute('role', 'alert');

  const submitButton = createElement('button', { type: 'submit', className: 'button' });

  const showConnecting = (isConnecting: boolean) => {
    submitButton.disabled = isConnecting;

    submitButton.textContent = isConnecting ? 'Connecting…' : 'Connect';
  };

  showConnecting(false);

  const showProblem = (message: string, faultyInput: HTMLInputElement) => {
    errorText.textContent = message;

    faultyInput.setAttribute('aria-invalid', 'true');
    faultyInput.setAttribute('aria-describedby', errorText.id);

    faultyInput.focus();
  };

  const clearProblem = () => {
    errorText.textContent = '';

    for (const input of [codeInput, nameInput]) {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  };

  const submitCode = async () => {
    clearProblem();

    const [code, name] = [codeInput.value.trim(), nameInput.value.trim()];

    if (!code) {
      showProblem('Enter the code.', codeInput);

      return;
    }

    if (!name) {
      showProblem('Enter a name.', nameInput);

      return;
    }

    if (!Value.Check(DeviceName, name)) {
      showProblem('Use a name without tabs or other invisible characters.', nameInput);

      return;
    }

    showConnecting(true);

    const errorMessage = await sendRequest({ type: 'connect', code, name });

    showConnecting(false);

    // On success, the stored state changes and replaces this form.
    if (errorMessage !== null) {
      showProblem(errorMessage, codeInput);
    }
  };

  const connectForm = createElement(
    'form',
    {
      noValidate: true,
      onsubmit: (submitEvent) => {
        submitEvent.preventDefault();

        void submitCode();
      },
    },
    createElement('label', { htmlFor: codeInput.id }, 'Code'),
    codeInput,
    createElement('label', { htmlFor: nameInput.id }, 'Name for this browser'),
    nameInput,
    errorText,
    submitButton,
  );

  let giveUpTimer: ReturnType<typeof setTimeout> | undefined;

  return {
    elements: [
      createElement('h1', {}, wasRevoked ? 'This browser was disconnected' : 'Connect this browser'),
      createElement(
        'p',
        {},
        wasRevoked
          ? 'Its bookmarks no longer sync. To connect it again, get a new code in the web app, under Browsers.'
          : 'Get a code in the web app, under Browsers.',
      ),
      connectForm,
    ],

    // For an attempt that an earlier popup started.
    refresh: async () => {
      const connectAttempt = await storedConnectAttempt.get();

      const remainingMs = remainingConnectMs(connectAttempt);

      const errorMessage = recentConnectError(connectAttempt);

      clearTimeout(giveUpTimer);

      showConnecting(remainingMs > 0);

      if (remainingMs > 0) {
        clearProblem();

        giveUpTimer = setTimeout(() => {
          showConnecting(false);
        }, remainingMs);
      } else if (errorMessage !== null) {
        showProblem(errorMessage, codeInput);
      }
    },
  };
}

function createConnectedView(): PopupView {
  // Takes the focus from the form it replaces, and so gets read aloud.
  const heading = createElement('h1', { tabIndex: -1 }, 'Connected');

  heading.dataset.autofocus = '';

  const syncText = createElement('p');

  const errorText = createElement('p', { className: 'field-error' });

  errorText.setAttribute('role', 'alert');

  const disconnectButton = createElement(
    'button',
    {
      type: 'button',
      className: 'button button-quiet',
      onclick: () => {
        void sendRequest({ type: 'disconnect' }).then((errorMessage) => {
          errorText.textContent = errorMessage ?? '';
        });
      },
    },
    'Disconnect',
  );

  const xSource = createXSource((mode) => sendRequest({ type: 'sync-source', kind: 'x', mode }));

  return {
    elements: [heading, syncText, errorText, xSource.element, disconnectButton],

    refresh: async () => {
      const { lastSyncedAt, lastError } = await storedSyncStatus.get();

      syncText.textContent = lastSyncedAt
        ? `Last synced ${new Date(lastSyncedAt).toLocaleString()}.`
        : 'Waiting for the first sync.';

      errorText.textContent = lastError ?? '';

      await xSource.refresh();
    },
  };
}

/** Returns what went wrong, or null. */
async function sendRequest(popupRequest: PopupRequest): Promise<string | null> {
  try {
    const popupReply = await askWorker(popupRequest);

    return popupReply.ok ? null : popupReply.message;
  } catch {
    // Chrome couldn't reach the worker, or it stopped before it replied.
    return 'The extension didn’t answer. Try again.';
  }
}
