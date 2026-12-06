import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api';
import { resetOfflineDbForTests } from './db';
import { clearSavedCopies, withSavedCopy } from './saved-copy';

const offline = () => Promise.reject(new ApiError(0, 'NETWORK_ERROR', 'offline'));
const flush = () => new Promise((r) => setTimeout(r, 20));

beforeEach(async () => {
  await resetOfflineDbForTests();
  globalThis.indexedDB = new IDBFactory();
});

describe('saved copies of field screens', () => {
  it('falls back to the last copy when the server cannot be reached', async () => {
    expect(await withSavedCopy('u1', ['runs', 'r1'], async () => ({ v: 1 }))).toEqual({ v: 1 });
    await flush();
    expect(await withSavedCopy('u1', ['runs', 'r1'], offline)).toEqual({ v: 1 });
  });

  it('never serves one person’s copy to another, nor hides server errors', async () => {
    await withSavedCopy('u1', ['runs', 'r1'], async () => ({ v: 1 }));
    await flush();
    await expect(withSavedCopy('u2', ['runs', 'r1'], offline)).rejects.toMatchObject({
      status: 0,
    });
    await expect(
      withSavedCopy('u1', ['runs', 'r1'], () =>
        Promise.reject(new ApiError(404, 'NOT_FOUND', 'x')),
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('copies are deleted on sign-out', async () => {
    await withSavedCopy('u1', ['runs', 'r1'], async () => ({ v: 1 }));
    await flush();
    await clearSavedCopies();
    await expect(withSavedCopy('u1', ['runs', 'r1'], offline)).rejects.toBeInstanceOf(ApiError);
  });
});
