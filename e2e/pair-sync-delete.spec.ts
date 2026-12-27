import type { Worker } from '@playwright/test';
import { APP_PASSWORD } from './environment.ts';
import { expect, test } from './extension-test.ts';

const BOOKMARKS_BAR_ID = '1';

const GUIDE_URL = 'https://ops.example/guide';

const RECIPE_URL = 'https://food.example/recipe';

/** Saves two bookmarks in the browser, one of them in a folder. */
function saveBrowserBookmarks(extensionWorker: Worker) {
  return extensionWorker.evaluate(
    async ({ barId, guideUrl, recipeUrl }) => {
      const workFolder = await chrome.bookmarks.create({ parentId: barId, title: 'Work' });

      await chrome.bookmarks.create({ parentId: workFolder.id, title: 'Ops guide', url: guideUrl });

      await chrome.bookmarks.create({ parentId: barId, title: 'Bread recipe', url: recipeUrl });
    },
    { barId: BOOKMARKS_BAR_ID, guideUrl: GUIDE_URL, recipeUrl: RECIPE_URL },
  );
}

/** Each copy in the browser, as "folder / title". */
function findBrowserCopies(extensionWorker: Worker, url: string): Promise<string[]> {
  return extensionWorker.evaluate(async (searchedUrl) => {
    const foundNodes = await chrome.bookmarks.search({ url: searchedUrl });

    return Promise.all(
      foundNodes.map(async ({ parentId, title }) => {
        const [parentFolder] = await chrome.bookmarks.get(parentId!);

        return `${parentFolder!.title} / ${title}`;
      }),
    );
  }, url);
}

test('a deleted bookmark leaves the browser, and a restored one comes back', async ({
  page,
  context,
  extensionWorker,
}) => {
  await saveBrowserBookmarks(extensionWorker);

  await test.step('pair the browser', async () => {
    await page.goto('/devices');

    await page.getByLabel('Password').fill(APP_PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();

    await page.getByRole('button', { name: 'Connect a browser' }).click();

    const pairingCode = await page.getByText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/).innerText();

    const popupPage = await context.newPage();

    await popupPage.goto(new URL('popup.html', extensionWorker.url()).href);

    await popupPage.getByLabel('Code').fill(pairingCode);
    await popupPage.getByLabel('Name for this browser').fill('Test browser');
    await popupPage.getByRole('button', { name: 'Connect' }).click();

    await expect(popupPage.getByRole('heading', { name: 'Connected' })).toBeVisible();

    await popupPage.close();

    await page.getByRole('button', { name: 'Done' }).click();

    await expect(page.getByRole('heading', { name: 'Test browser' })).toBeVisible();
  });

  await test.step('its bookmarks arrive', async () => {
    await page.getByRole('link', { name: 'Search' }).click();

    await expect(page.getByRole('link', { name: 'Ops guide' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Bread recipe' })).toBeVisible();
  });

  await test.step('delete one in the web app', async () => {
    await page.getByRole('button', { name: 'Details of Ops guide' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();

    await expect(page.getByRole('link', { name: 'Ops guide' })).toBeHidden();

    await expect.poll(() => findBrowserCopies(extensionWorker, GUIDE_URL)).toEqual([]);

    expect(await findBrowserCopies(extensionWorker, RECIPE_URL)).toEqual(['Bookmarks bar / Bread recipe']);
  });

  await test.step('restore it', async () => {
    await page.getByRole('link', { name: 'Trash' }).click();
    await page.getByRole('button', { name: 'Restore Ops guide' }).click();

    await expect.poll(() => findBrowserCopies(extensionWorker, GUIDE_URL)).toEqual(['Work / Ops guide']);

    await page.getByRole('link', { name: 'Search' }).click();

    await expect(page.getByRole('link', { name: 'Ops guide' })).toBeVisible();
  });
});
