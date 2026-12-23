// Grows into the per-file test databases of task 1.12. Until then, DB tests
// run against fav_test as the app role, using temporary tables.
export const testDbConfig = {
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://fav_app:fav_app@localhost:5433/fav_test',
};
