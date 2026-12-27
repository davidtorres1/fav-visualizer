/** Tries again until `check` stops throwing. After `patienceMs`, its last error counts. */
export async function waitUntil(check: () => void | Promise<void>, patienceMs = 15_000) {
  const deadline = Date.now() + patienceMs;

  for (;;) {
    try {
      await check();

      return;
    } catch (checkError) {
      if (Date.now() > deadline) {
        throw checkError;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
