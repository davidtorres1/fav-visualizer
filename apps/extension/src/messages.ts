import { DeviceName } from '@fav/shared';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';

/** What the popup asks the worker, which goes on when the popup closes. */
export const PopupRequest = Type.Union([
  Type.Object({ type: Type.Literal('connect'), code: Type.String({ minLength: 1, maxLength: 32 }), name: DeviceName }),
  Type.Object({ type: Type.Literal('disconnect') }),
  Type.Object({
    type: Type.Literal('sync-source'),
    kind: Type.Literal('x'),
    mode: Type.Union([Type.Literal('new'), Type.Literal('full')]),
  }),
]);
export type PopupRequest = Static<typeof PopupRequest>;

/** Success, or what to tell the user. */
export type PopupReply = { ok: true } | { ok: false; message: string };

export async function askWorker(popupRequest: PopupRequest): Promise<PopupReply> {
  return chrome.runtime.sendMessage<PopupRequest, PopupReply>(popupRequest);
}

/** Registers the one handler for popup requests. Call it while the worker starts. */
export function onPopupRequest(handlePopupRequest: (popupRequest: PopupRequest) => Promise<void>) {
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (reply: PopupReply) => void) => {
    // Only from the extension's own pages: its scripts at x.com share a process with that site.
    const isFromPopup = sender.url?.startsWith(chrome.runtime.getURL('')) === true;

    if (!isFromPopup || !Value.Check(PopupRequest, message)) {
      return false;
    }

    handlePopupRequest(message).then(
      () => {
        sendResponse({ ok: true });
      },
      (requestError: unknown) => {
        sendResponse({ ok: false, message: requestError instanceof Error ? requestError.message : String(requestError) });
      },
    );

    // Tells Chrome that the reply comes later.
    return true;
  });
}
