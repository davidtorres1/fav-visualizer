import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { CAPTURE_CHANNEL, type CapturedResponse } from './page-messages.ts';

/** `…/i/api/graphql/<id>/Bookmarks?variables=…` */
const BOOKMARKS_REQUEST = /\/graphql\/[^/]+\/Bookmarks(?:\?|$)/;

/** The part of the page's own state that says who is signed in. */
interface PageState {
  session?: { user_id?: unknown };
  entities?: { users?: { entities?: Record<string, { screen_name?: unknown } | undefined> } };
}

/**
 * Runs in the page's own world, before its scripts: copies the bookmarks that X's
 * web app loads (TD §3.2). It sends no requests, and changes none.
 */
export default defineUnlistedScript(() => {
  captureXhr();

  captureFetch();

  keepDrawingWhenHidden();
});

function captureXhr() {
  type OpenRequest = (...openArguments: unknown[]) => void;

  const originalOpen = Reflect.get(XMLHttpRequest.prototype, 'open') as OpenRequest;

  const openAndCapture = function open(this: XMLHttpRequest, ...openArguments: unknown[]) {
    const requestUrl = String(openArguments[1]);

    if (BOOKMARKS_REQUEST.test(requestUrl)) {
      this.addEventListener('load', () => {
        forward(requestUrl, this.status, readBody(this));
      });
    }

    Reflect.apply(originalOpen, this, openArguments);
  };

  Reflect.set(XMLHttpRequest.prototype, 'open', openAndCapture);
}

function readBody(xhr: XMLHttpRequest): string {
  return xhr.responseType === '' || xhr.responseType === 'text' ? xhr.responseText : JSON.stringify(xhr.response);
}

function captureFetch() {
  const originalFetch = window.fetch.bind(window);

  window.fetch = async function fetch(...fetchArguments) {
    const response = await originalFetch(...fetchArguments);

    const [requestTarget] = fetchArguments;

    const requestUrl = requestTarget instanceof Request ? requestTarget.url : String(requestTarget);

    if (BOOKMARKS_REQUEST.test(requestUrl)) {
      // A copy: the page reads the response itself. What fails there fails here too.
      response
        .clone()
        .text()
        .then((body) => {
          forward(requestUrl, response.status, body);
        })
        .catch(() => undefined);
    }

    return response;
  };
}

/** Chrome doesn't draw a tab in the background, and the page loads more only when it's drawn. */
function keepDrawingWhenHidden() {
  const originalRequest = window.requestAnimationFrame.bind(window);

  const originalCancel = window.cancelAnimationFrame.bind(window);

  // Negative, so that they can't be taken for Chrome's own.
  window.requestAnimationFrame = (drawFrame) =>
    document.hidden
      ? -window.setTimeout(() => {
          drawFrame(performance.now());
        })
      : originalRequest(drawFrame);

  window.cancelAnimationFrame = (frameId) => {
    if (frameId < 0) {
      window.clearTimeout(-frameId);
    } else {
      originalCancel(frameId);
    }
  };
}

function forward(requestUrl: string, status: number, body: string) {
  const capturedResponse: CapturedResponse = { type: 'x-response', requestUrl, status, body, account: readAccount() };

  window.postMessage({ channel: CAPTURE_CHANNEL, capturedResponse }, window.location.origin);
}

function readAccount(): { id: unknown; handle: unknown } {
  const { session, entities } = (window as { __INITIAL_STATE__?: PageState }).__INITIAL_STATE__ ?? {};

  // `twid=u%3D<id>`
  const id =
    typeof session?.user_id === 'string' ? session.user_id : /(?:^|; )twid=u%3D(\d+)/.exec(document.cookie)?.[1];

  const profileLink = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');

  const handle =
    entities?.users?.entities?.[id ?? '']?.screen_name ?? profileLink?.getAttribute('href')?.replace('/', '');

  return { id: id ?? null, handle: handle ?? null };
}
