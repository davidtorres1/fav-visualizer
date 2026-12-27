import { defineBackground } from 'wxt/utils/define-background';
import { onPopupRequest } from './messages.ts';
import { createConnectAttempts } from './pairing/connect-attempt.ts';
import { connectBrowser, disconnectBrowser } from './pairing/connection.ts';
import { createOutbox } from './storage/outbox.ts';

// Listeners go here, at the top level of `main`: Chrome restarts the worker for
// an event and only delivers it to listeners registered right away.
export default defineBackground(() => {
  // Keeps the token away from scripts the extension may run in web pages.
  void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

  const outbox = createOutbox();

  const connectAttempts = createConnectAttempts();

  onPopupRequest((popupRequest) =>
    popupRequest.type === 'connect'
      ? connectAttempts.run(() => connectBrowser(popupRequest, outbox))
      : disconnectBrowser(outbox),
  );
});
