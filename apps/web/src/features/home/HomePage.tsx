import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../../api/client.ts';
import { queryKeys } from '../../api/query-keys.ts';

/** A placeholder until search takes this route (task 3.5). Shows that the API answers. */
export function HomePage() {
  const healthQuery = useQuery({
    queryKey: queryKeys.serverHealth,
    queryFn: ({ signal }) => apiFetch<{ status: 'ok' }>('/healthz', { signal }),
    throwOnError: true,
  });

  return (
    <section className="notice">
      <h1 className="notice-title">fav-visualizer</h1>
      <p role="status">{healthQuery.isSuccess ? 'Connected to the server.' : 'Connecting to the server…'}</p>
    </section>
  );
}
