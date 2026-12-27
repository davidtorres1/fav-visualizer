import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { CAPTURE_CHANNEL, SCROLL_MESSAGE } from './page-messages.ts';

/**
 * Runs beside the page, in the extension's own world: hands what the capture script
 * copied to the worker, and scrolls when the worker says so.
 */
export default defineUnlistedScript(() => {
  window.addEventListener('message', ({ source, data: pageMessage }: MessageEvent<unknown>) => {
    if (source === window && isCaptureMessage(pageMessage)) {
      // The worker may have stopped, and nobody reads it then.
      chrome.runtime.sendMessage(pageMessage.capturedResponse).catch(() => undefined);
    }
  });

  chrome.runtime.onMessage.addListener((workerMessage: { type?: unknown } | null) => {
    if (workerMessage?.type === SCROLL_MESSAGE.type) {
      window.scrollTo(0, document.documentElement.scrollHeight);

      // In a tab that isn't drawn, scrolling doesn't fire it.
      window.dispatchEvent(new Event('scroll'));
    }
  });
});

function isCaptureMessage(pageMessage: unknown): pageMessage is { capturedResponse: unknown } {
  return (
    typeof pageMessage === 'object' &&
    pageMessage !== null &&
    'channel' in pageMessage &&
    pageMessage.channel === CAPTURE_CHANNEL &&
    'capturedResponse' in pageMessage
  );
}
