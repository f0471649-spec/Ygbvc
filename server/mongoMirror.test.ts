import assert from 'node:assert/strict';
import test from 'node:test';
import {
  diffTableSnapshots,
  extractMutatedTable,
  mongoDocToRow,
  rowToMongoDoc,
} from './mongoMirror.ts';

test('extractMutatedTable detects INSERT/UPDATE/DELETE across known tables and ignores SELECTs', () => {
  assert.equal(extractMutatedTable('INSERT INTO videos (id, title) VALUES (?, ?)'), 'videos');
  assert.equal(
    extractMutatedTable('  /* comment */\nINSERT OR REPLACE INTO "channels" (id) VALUES (?)'),
    'channels'
  );
  assert.equal(extractMutatedTable('UPDATE videos SET views = views + 1 WHERE id = ?'), 'videos');
  assert.equal(extractMutatedTable('DELETE FROM categories WHERE id = ?'), 'categories');
  assert.equal(extractMutatedTable('SELECT * FROM videos WHERE id = ?'), null);
  assert.equal(extractMutatedTable('UPDATE unknown_table SET x = 1'), null);
});

test('rowToMongoDoc and mongoDocToRow round-trip string and numeric ids cleanly', () => {
  const videoRow = { id: 'vid-abc', title: 'Test', views: 12 };
  const doc = rowToMongoDoc(videoRow);
  assert.equal(doc._id, 'vid-abc');
  assert.equal(doc.title, 'Test');
  assert.deepEqual(mongoDocToRow(doc), videoRow);

  const adRow = { id: 1, native_enabled: 1 };
  const adDoc = rowToMongoDoc(adRow);
  assert.equal(adDoc._id, '1');
  assert.equal(adDoc.id, 1);
  assert.deepEqual(mongoDocToRow(adDoc), adRow);
});

test('diffTableSnapshots emits minimal upserts and deletes', () => {
  const rowA = { id: 'a', title: 'Alpha', views: 1 };
  const rowB = { id: 'b', title: 'Beta', views: 2 };
  const first = diffTableSnapshots(new Map(), [rowA, rowB]);
  assert.equal(first.upserts.length, 2);
  assert.equal(first.deletes.length, 0);

  // Unchanged snapshot produces zero writes
  const noop = diffTableSnapshots(first.nextHashes, [rowA, rowB]);
  assert.equal(noop.upserts.length, 0);
  assert.equal(noop.deletes.length, 0);

  // Updating A and deleting B emits 1 upsert + 1 delete
  const rowAUpdated = { id: 'a', title: 'Alpha v2', views: 5 };
  const rowC = { id: 'c', title: 'Gamma', views: 1 };
  const second = diffTableSnapshots(first.nextHashes, [rowAUpdated, rowC]);
  assert.deepEqual(
    second.upserts.map((u) => u.id),
    ['a', 'c']
  );
  assert.deepEqual(second.deletes, ['b']);
});
