import { once } from 'node:events';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after } from 'node:test';

/** A web server on this machine, closed after the test file. Paths without a route get a 404. */
export async function startTestHttpServer(routes: Record<string, RequestListener>) {
  const httpServer = createServer((request, response) => {
    const { pathname } = new URL(request.url!, 'http://test');

    const answerRoute = routes[pathname];

    if (answerRoute) {
      answerRoute(request, response);

      return;
    }

    response.writeHead(404).end('Not found');
  });

  httpServer.listen(0, '127.0.0.1');

  await once(httpServer, 'listening');

  after(() => {
    httpServer.close();

    httpServer.closeAllConnections();
  });

  const { port } = httpServer.address() as AddressInfo;

  return { port, host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` };
}
