import type { BookmarkDetail, SetTagsRequest, Tag } from '@fav/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test } from 'vitest';
import { errorResponse, mswServer } from '../../../test/msw.ts';
import { renderApp } from '../../../test/render-app.tsx';

const tagId = (index: number) => `0190b6c4-7e3a-7c1d-8f2e-00000000000${index}`;

const makeTag = (index: number, name: string, tagFields: Partial<Tag> = {}): Tag => ({
  id: tagId(index),
  name,
  count: index,
  createdBy: 'llm',
  aliases: [],
  blocked: false,
  ...tagFields,
});

const BOOKMARK_ID = '0190b6c4-7e3a-7c1d-8f2e-123456789abc';

let storedTags: Tag[];

let storedBookmark: BookmarkDetail;

let receivedChanges: string[];

beforeEach(() => {
  storedTags = [
    makeTag(1, 'js'),
    makeTag(2, 'javascript', { aliases: ['ecmascript'] }),
    makeTag(3, 'css'),
    makeTag(4, 'spam', { blocked: true }),
  ];

  storedBookmark = {
    id: BOOKMARK_ID,
    url: 'https://a.example/',
    title: 'A page',
    domain: 'a.example',
    tags: [
      { id: tagId(1), name: 'js', source: 'llm' },
      { id: tagId(3), name: 'css', source: 'user' },
    ],
    status: 'active',
    lowValue: false,
    sourceIds: [],
    createdAt: '2026-12-26T12:00:00.000Z',
    placements: [],
    tagging: { status: 'done' },
  };

  receivedChanges = [];

  const removeStored = (removedId: unknown) => {
    storedTags = storedTags.filter(({ id }) => id !== removedId);
  };

  mswServer.use(
    http.get('/v1/auth/me', () => new HttpResponse(null, { status: 204 })),
    http.get('/v1/folders', () => HttpResponse.json({ sources: [] })),
    http.get('/v1/bookmarks', () => HttpResponse.json({ items: [storedBookmark], nextCursor: null })),
    http.get('/v1/bookmarks/:id', () => HttpResponse.json(storedBookmark)),
    http.get('/v1/tags', () => HttpResponse.json({ items: storedTags })),
    http.patch('/v1/tags/:id', async ({ request, params }) => {
      const { name } = (await request.json()) as { name: string };

      receivedChanges.push(`rename ${name}`);

      const nameOwner = storedTags.find((tag) => tag.name === name);

      if (nameOwner) {
        return errorResponse('TAG_EXISTS', { message: 'It’s taken.', details: { existingId: nameOwner.id } });
      }

      storedTags = storedTags.map((tag) => (tag.id === params.id ? { ...tag, name } : tag));

      return HttpResponse.json(storedTags.find(({ id }) => id === params.id));
    }),
    http.post('/v1/tags/:id/merge', async ({ request, params }) => {
      const { intoTagId } = (await request.json()) as { intoTagId: string };

      receivedChanges.push(`merge ${String(params.id)} into ${intoTagId}`);

      removeStored(params.id);

      return HttpResponse.json(storedTags.find(({ id }) => id === intoTagId));
    }),
    http.delete('/v1/tags/:id', ({ request, params }) => {
      receivedChanges.push(`delete ${String(params.id)} ${new URL(request.url).search}`);

      removeStored(params.id);

      return new HttpResponse(null, { status: 204 });
    }),
    http.put('/v1/bookmarks/:id/tags', async ({ request }) => {
      const { tags } = (await request.json()) as SetTagsRequest;

      receivedChanges.push(tags.join());

      storedBookmark = {
        ...storedBookmark,
        tags: tags.map(
          (name, index) =>
            storedBookmark.tags.find((tag) => tag.name === name) ?? { id: `new-${index}`, name, source: 'user' },
        ),
      };

      return HttpResponse.json(storedBookmark);
    }),
  );
});

const click = async (buttonName: string) => {
  await userEvent.click(await screen.findByRole('button', { name: buttonName }));
};

test('lists the tags with their use and other names, the most used first', async () => {
  renderApp('/tags');

  const tagList = await screen.findByRole('list', { name: 'Tags' });

  expect(within(tagList).getAllByRole('heading').map(({ textContent }) => textContent)).toEqual(['css', 'javascript', 'js']);
  expect(tagList).toHaveTextContent('2 bookmarks · also ecmascript');
  expect(within(tagList).getByRole('link', { name: '2 bookmarks' })).toHaveAttribute('href', `/?tag=${tagId(2)}`);

  await userEvent.type(screen.getByRole('searchbox', { name: 'Find a tag' }), 'ecma');

  expect(within(tagList).getAllByRole('heading').map(({ textContent }) => textContent)).toEqual(['javascript']);
});

test('renames a tag', async () => {
  renderApp('/tags');

  await click('Rename css');

  const nameInput = screen.getByRole('textbox', { name: 'New name' });

  await userEvent.clear(nameInput);

  await userEvent.type(nameInput, '#{Enter}');

  expect(screen.getByRole('alert')).toHaveTextContent('Enter a name');

  await userEvent.clear(nameInput);

  await userEvent.type(nameInput, 'Style Sheets{Enter}');

  expect(await screen.findByRole('heading', { name: 'style-sheet' })).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(receivedChanges).toEqual(['rename style-sheet']);
});

test('offers to merge when the new name is taken', async () => {
  renderApp('/tags');

  await click('Rename js');

  const nameInput = screen.getByRole('textbox', { name: 'New name' });

  await userEvent.clear(nameInput);

  await userEvent.type(nameInput, 'JavaScript{Enter}');

  await click('Merge them');

  expect(await screen.findByText('“js” is now part of “javascript”.')).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(receivedChanges).toEqual(['rename javascript', `merge ${tagId(1)} into ${tagId(2)}`]);

  await waitFor(() => {
    expect(screen.queryByRole('heading', { name: 'js' })).not.toBeInTheDocument();
  });
});

test('merges a tag into the chosen one', async () => {
  renderApp('/tags');

  await click('Merge js');

  await click('Merge');

  expect(screen.getByRole('alert')).toHaveTextContent('Choose the tag');

  const targetSelect = screen.getByRole('combobox', { name: 'Merge into' });

  expect(within(targetSelect).queryByRole('option', { name: 'spam' })).not.toBeInTheDocument();

  await userEvent.selectOptions(targetSelect, 'css');

  await click('Merge');

  await waitFor(() => {
    expect(receivedChanges).toEqual([`merge ${tagId(1)} into ${tagId(3)}`]);
  });
});

test('deletes a tag, and blocks it when asked to', async () => {
  renderApp('/tags');

  await click('Delete css');

  await click('Delete');

  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  await click('Delete js');

  await userEvent.click(screen.getByRole('checkbox', { name: /Block from AI/ }));

  await click('Delete');

  expect(await screen.findByText('“js” deleted and blocked.')).toBeInTheDocument();
  expect(receivedChanges).toEqual([`delete ${tagId(3)} ?block=false`, `delete ${tagId(1)} ?block=true`]);
});

test('allows a blocked tag again', async () => {
  renderApp('/tags');

  await click('Allow spam again');

  await waitFor(() => {
    expect(screen.queryByRole('list', { name: 'Blocked tags' })).not.toBeInTheDocument();
  });

  expect(receivedChanges).toEqual([`delete ${tagId(4)} ?block=false`]);
});

test('the panel adds and removes tags, up to three', async () => {
  renderApp(`/?id=${BOOKMARK_ID}`);

  const tagSection = await screen.findByRole('region', { name: 'Tags' });

  const tagInput = within(tagSection).getByLabelText('New tag');

  const readChips = () => within(tagSection).getAllByRole('listitem').map(({ textContent }) => textContent);

  expect(readChips()).toEqual(['js×', 'cssyours×']);

  await userEvent.type(tagInput, 'Web Pages{Enter}');

  await waitFor(() => {
    expect(readChips()).toEqual(['js×', 'cssyours×', 'web-pageyours×']);
  });

  expect(tagInput).toHaveValue('');

  await userEvent.type(tagInput, 'fourth{Enter}');

  expect(within(tagSection).getByRole('alert')).toHaveTextContent('Remove one first');
  expect(receivedChanges).toEqual(['js,css,web-page']);

  await click('Remove tag js');

  await waitFor(() => {
    expect(readChips()).toEqual(['cssyours×', 'web-pageyours×']);
  });

  expect(tagInput).toHaveFocus();
});

test('says why a tag could not be added', async () => {
  mswServer.use(
    http.put('/v1/bookmarks/:id/tags', () => errorResponse('TAG_BLOCKED', { message: 'The tag “spam” is blocked.' })),
  );

  renderApp(`/?id=${BOOKMARK_ID}`);

  const tagSection = await screen.findByRole('region', { name: 'Tags' });

  const tagInput = within(tagSection).getByLabelText('New tag');

  await userEvent.type(tagInput, 'spam{Enter}');

  expect(await within(tagSection).findByRole('alert')).toHaveTextContent('The tag “spam” is blocked.');
  expect(tagInput).toHaveValue('spam');
});
