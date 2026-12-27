/**
 * Every TanStack Query key in one place, so a mutation or a WebSocket message
 * can invalidate exactly the queries it affects.
 */
export const queryKeys = {
  isLoggedIn: ['is-logged-in'] as const,
  devices: ['devices'] as const,
  serverHealth: ['server-health'] as const,
};
