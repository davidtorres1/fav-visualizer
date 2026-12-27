import type { XSyncBatch } from '@fav/shared';
import { Type } from 'typebox';
import { createStoredValue } from '../../storage/stored-value.ts';

/** The ids of the posts the server has, by the id of the account that saved them. */
const storedUploadedPosts = createStoredValue(
  'xUploadedPosts',
  Type.Record(Type.String(), Type.Array(Type.String())),
  {},
);

export async function readUploadedPostIds(accountId: string): Promise<Set<string>> {
  return new Set((await storedUploadedPosts.get())[accountId]);
}

export async function addUploadedPosts({ account, items }: XSyncBatch): Promise<void> {
  const uploadedPosts = await storedUploadedPosts.get();

  const postIds = new Set([...(uploadedPosts[account.id] ?? []), ...items.map(({ postId }) => postId)]);

  await storedUploadedPosts.set({ ...uploadedPosts, [account.id]: [...postIds] });
}

export const forgetUploadedPosts = () => storedUploadedPosts.clear();
