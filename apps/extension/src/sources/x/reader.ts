import type { SourceReader } from '../reader.ts';
import { openBookmarksTab, removePageScripts, X_HOST_PERMISSION } from './bookmarks-tab.ts';
import { runXReader } from './runner.ts';
import { addUploadedPosts, forgetUploadedPosts, readUploadedPostIds } from './uploaded-posts.ts';

/** Posts bookmarked on X, from the account that is signed in there (TD §3.2 "The X reader"). */
export const xReader: SourceReader<'x'> = {
  kind: 'x',
  hostPermissions: [X_HOST_PERMISSION],
  run: (runOptions) => runXReader(runOptions, { openPage: openBookmarksTab, readUploadedPostIds }),
  cleanUp: removePageScripts,
  noteUploaded: addUploadedPosts,
  forgetUploads: forgetUploadedPosts,
};
