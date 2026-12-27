import { waitFor } from '@testing-library/react';
import { expect } from 'vitest';

/** Every WebSocket the app made in this test, oldest first. */
export const openedSockets: FakeWebSocket[] = [];

/** A `WebSocket` that does nothing by itself: tests play the server. */
export class FakeWebSocket extends EventTarget {
  readonly url: string;
  isClosed = false;

  constructor(url: string) {
    super();

    this.url = url;

    openedSockets.push(this);
  }

  send() {}

  close() {
    this.isClosed = true;
  }

  acceptConnection() {
    this.dispatchEvent(new Event('open'));
  }

  receive(serverMessage: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(serverMessage) }));
  }

  drop() {
    this.isClosed = true;

    this.dispatchEvent(new Event('close'));
  }
}

/** The latest socket, once the app made this many. */
export const waitForSocket = (socketCount = 1) =>
  waitFor(() => {
    expect(openedSockets).toHaveLength(socketCount);

    return openedSockets.at(-1)!;
  });
