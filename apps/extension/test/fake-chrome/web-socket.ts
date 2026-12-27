/** A `WebSocket` that does nothing by itself: tests play the server. */
export function createFakeWebSockets() {
  const openedSockets: FakeWebSocket[] = [];

  class FakeWebSocket extends EventTarget {
    readonly url: string;
    readonly sentMessages: unknown[] = [];
    isClosed = false;

    constructor(url: string) {
      super();

      this.url = url;

      openedSockets.push(this);
    }

    send(messageText: string) {
      this.sentMessages.push(JSON.parse(messageText));
    }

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

  return { FakeWebSocket, openedSockets };
}
