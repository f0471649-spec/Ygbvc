import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { MongoClient, type AnyBulkWriteOperation, type Db, type Document } from 'mongodb';

export const SYNC_TABLES = [
  'ad_settings',
  'admins',
  'app_migrations',
  'categories',
  'channels',
  'contact_messages',
  'models',
  'videos',
] as const;

export type SyncTableName = (typeof SYNC_TABLES)[number];

const SYNC_TABLE_SET = new Set<string>(SYNC_TABLES);

/**
 * Pure helper: extracts the target table name if a SQL statement mutates one
 * of the replicated KinoVault tables. Returns null for reads or unknown tables.
 */
export function extractMutatedTable(sql: string): SyncTableName | null {
  const cleaned = String(sql || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .trim();
  if (!cleaned) return null;

  const insertMatch = /^(?:INSERT\s+(?:OR\s+\w+\s+)?INTO|REPLACE\s+INTO)\s+[`"'[\]]?(\w+)[`"'[\]]?/i.exec(
    cleaned
  );
  if (insertMatch) {
    const name = insertMatch[1].toLowerCase();
    return SYNC_TABLE_SET.has(name) ? (name as SyncTableName) : null;
  }

  const updateMatch = /^UPDATE\s+(?:OR\s+\w+\s+)?[`"'[\]]?(\w+)[`"'[\]]?/i.exec(cleaned);
  if (updateMatch) {
    const name = updateMatch[1].toLowerCase();
    return SYNC_TABLE_SET.has(name) ? (name as SyncTableName) : null;
  }

  const deleteMatch = /^DELETE\s+FROM\s+[`"'[\]]?(\w+)[`"'[\]]?/i.exec(cleaned);
  if (deleteMatch) {
    const name = deleteMatch[1].toLowerCase();
    return SYNC_TABLE_SET.has(name) ? (name as SyncTableName) : null;
  }

  return null;
}

/**
 * Pure helper: converts a SQLite row into a MongoDB document keyed by string `_id`.
 */
export function rowToMongoDoc(row: Record<string, unknown>): Record<string, unknown> {
  if (row.id === undefined || row.id === null) {
    throw new Error('Cannot mirror row without primary key "id".');
  }
  return {
    ...row,
    _id: String(row.id),
  };
}

/**
 * Pure helper: strips MongoDB's `_id` field so the document fits the SQLite schema cleanly.
 */
export function mongoDocToRow(doc: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc)) {
    if (k === '_id') continue;
    copy[k] = v;
  }
  return copy;
}

/**
 * Pure helper: computes minimal diff operations (upserts & deletes) between
 * a previous row hash snapshot and the current snapshot for a single table.
 */
export function diffTableSnapshots(
  prevHashes: Map<string, string>,
  currentRows: Array<Record<string, unknown>>
): {
  upserts: Array<{ id: string; doc: Record<string, unknown>; hash: string }>;
  deletes: string[];
  nextHashes: Map<string, string>;
} {
  const nextHashes = new Map<string, string>();
  const upserts: Array<{ id: string; doc: Record<string, unknown>; hash: string }> = [];

  for (const row of currentRows) {
    const doc = rowToMongoDoc(row);
    const id = String(doc._id);
    const hash = JSON.stringify(doc);
    nextHashes.set(id, hash);
    if (prevHashes.get(id) !== hash) {
      upserts.push({ id, doc, hash });
    }
  }

  const deletes: string[] = [];
  for (const prevId of prevHashes.keys()) {
    if (!nextHashes.has(prevId)) {
      deletes.push(prevId);
    }
  }

  return { upserts, deletes, nextHashes };
}

function quoteIdent(name: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
    throw new Error(`Invalid SQL identifier: ${name}`);
  }
  return `"${name}"`;
}

function getTableColumns(sqliteDb: DatabaseSync, table: SyncTableName): Set<string> {
  const cols = sqliteDb.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() as Array<{
    name: string;
  }>;
  return new Set(cols.map((c) => c.name));
}

function readAllRows(sqliteDb: DatabaseSync, table: SyncTableName): Array<Record<string, unknown>> {
  return sqliteDb
    .prepare(`SELECT * FROM ${quoteIdent(table)}`)
    .all() as Array<Record<string, unknown>>;
}

function replaceMemTableRows(
  memDb: DatabaseSync,
  table: SyncTableName,
  rows: Array<Record<string, unknown>>
): void {
  const validCols = getTableColumns(memDb, table);
  memDb.exec('PRAGMA foreign_keys = OFF;');
  memDb.exec('BEGIN TRANSACTION;');
  try {
    memDb.prepare(`DELETE FROM ${quoteIdent(table)}`).run();
    for (const rawRow of rows) {
      const entries = Object.entries(rawRow).filter(
        ([k, v]) => validCols.has(k) && v !== undefined
      );
      if (entries.length === 0) continue;
      const colsSql = entries.map(([k]) => quoteIdent(k)).join(', ');
      const placeholders = entries.map(() => '?').join(', ');
      const values = entries.map(([, v]) => {
        if (v === null) return null;
        if (typeof v === 'boolean') return v ? 1 : 0;
        if (typeof v === 'number' || typeof v === 'string' || typeof v === 'bigint') return v;
        if (v instanceof Uint8Array) return v;
        return JSON.stringify(v);
      });
      memDb
        .prepare(`INSERT OR REPLACE INTO ${quoteIdent(table)} (${colsSql}) VALUES (${placeholders})`)
        .run(...values);
    }
    memDb.exec('COMMIT;');
  } catch (err) {
    memDb.exec('ROLLBACK;');
    throw err;
  } finally {
    memDb.exec('PRAGMA foreign_keys = ON;');
  }
}

export class MongoMirror {
  private client: MongoClient | null = null;
  private mongoDb: Db | null = null;
  private memDb: DatabaseSync | null = null;
  private dbName: string;
  private uri: string;
  private connected = false;
  private lastHashes = new Map<SyncTableName, Map<string, string>>();
  private writeQueue: Promise<void> = Promise.resolve();
  private lastWriteError: Error | null = null;

  constructor(uri: string, dbName: string = 'kinovault') {
    this.uri = uri.trim();
    this.dbName = dbName.trim() || 'kinovault';
    for (const table of SYNC_TABLES) {
      this.lastHashes.set(table, new Map());
    }
  }

  getStatus(): { engine: 'mongodb'; connected: boolean; dbName: string } {
    return {
      engine: 'mongodb',
      connected: this.connected,
      dbName: this.dbName,
    };
  }

  async connectAndHydrate(
    memDb: DatabaseSync,
    sqliteFallbackPath: string
  ): Promise<{ migratedFromSqlite: boolean; totalDocuments: number }> {
    const client = new MongoClient(this.uri, {
      serverSelectionTimeoutMS: 12000,
      maxPoolSize: 10,
    });
    try {
      await client.connect();
      const mongoDb = client.db(this.dbName);
      await mongoDb.command({ ping: 1 });
      this.client = client;
      this.mongoDb = mongoDb;
    } catch (err) {
      await client.close().catch(() => {});
      throw err;
    }
    const mongoDb = this.mongoDb;
    this.memDb = memDb;
    this.connected = true;

    await this.ensureIndexes(mongoDb);

    // Check if MongoDB Atlas is completely empty
    let existingTotal = 0;
    for (const table of SYNC_TABLES) {
      existingTotal += await mongoDb.collection(table).countDocuments();
    }

    let migratedFromSqlite = false;
    if (existingTotal === 0 && sqliteFallbackPath && fs.existsSync(sqliteFallbackPath)) {
      migratedFromSqlite = await this.migrateFromSqliteFile(mongoDb, sqliteFallbackPath);
    }

    // Hydrate runtime in-memory query engine directly from MongoDB Atlas
    let totalDocuments = 0;
    for (const table of SYNC_TABLES) {
      const docs = (await mongoDb.collection<Document>(table).find({}).toArray()) as Array<
        Record<string, unknown>
      >;
      const rows = docs.map(mongoDocToRow);
      if (rows.length > 0) {
        replaceMemTableRows(memDb, table, rows);
      }
      const hashMap = new Map<string, string>();
      for (const row of readAllRows(memDb, table)) {
        const doc = rowToMongoDoc(row);
        hashMap.set(String(doc._id), JSON.stringify(doc));
      }
      this.lastHashes.set(table, hashMap);
      totalDocuments += rows.length;
    }

    // If MongoDB had fewer rows than seeded defaults in memDb (e.g. brand new empty Atlas + no SQLite file),
    // push any seeded defaults (like ad_settings id=1 or env admin) up to Atlas immediately.
    for (const table of SYNC_TABLES) {
      const memRows = readAllRows(memDb, table);
      if (memRows.length > 0) {
        const existingCount = await mongoDb.collection(table).countDocuments();
        if (existingCount === 0) {
          this.lastHashes.set(table, new Map());
          this.scheduleTableSync(table);
        }
      }
    }
    await this.flush();

    return { migratedFromSqlite, totalDocuments };
  }

  private async ensureIndexes(mongoDb: Db): Promise<void> {
    const indexJobs: Array<Promise<unknown>> = [
      mongoDb.collection('videos').createIndex({ slug: 1 }, { unique: true, sparse: true }),
      mongoDb.collection('videos').createIndex({ type: 1 }),
      mongoDb.collection('videos').createIndex({ category_id: 1 }),
      mongoDb.collection('videos').createIndex({ channel_id: 1 }),
      mongoDb.collection('videos').createIndex({ created_at: -1 }),
      mongoDb.collection('videos').createIndex({ views: -1 }),
      mongoDb.collection('videos').createIndex({ original_url: 1 }),
      mongoDb.collection('categories').createIndex({ slug: 1 }, { unique: true, sparse: true }),
      mongoDb.collection('models').createIndex({ slug: 1 }, { unique: true, sparse: true }),
      mongoDb.collection('channels').createIndex({ slug: 1 }, { unique: true, sparse: true }),
      mongoDb.collection('admins').createIndex({ email: 1 }, { unique: true, sparse: true }),
      mongoDb.collection('contact_messages').createIndex({ created_at: -1 }),
    ];
    await Promise.allSettled(indexJobs);
  }

  private async migrateFromSqliteFile(mongoDb: Db, sqliteFallbackPath: string): Promise<boolean> {
    let sourceDb: DatabaseSync | null = null;
    let migratedAny = false;
    try {
      sourceDb = new DatabaseSync(sqliteFallbackPath, { readOnly: true });
      const existingTables = new Set(
        (
          sourceDb
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
            .all() as Array<{ name: string }>
        ).map((r) => r.name)
      );

      for (const table of SYNC_TABLES) {
        if (!existingTables.has(table)) continue;
        const rows = readAllRows(sourceDb, table);
        if (rows.length === 0) continue;
        const ops: AnyBulkWriteOperation<Document>[] = rows.map((row) => {
          const doc = rowToMongoDoc(row);
          return {
            replaceOne: {
              filter: { _id: doc._id as Document['_id'] },
              replacement: doc,
              upsert: true,
            },
          };
        });
        await mongoDb.collection<Document>(table).bulkWrite(ops, { ordered: false });
        migratedAny = true;
      }
      return migratedAny;
    } finally {
      sourceDb?.close();
    }
  }

  scheduleTableSync(table: SyncTableName): void {
    if (!this.connected || !this.mongoDb || !this.memDb) return;
    // Capture table snapshot synchronously right after the SQLite write commits
    const snapshotRows = readAllRows(this.memDb, table);
    const mongoDb = this.mongoDb;

    this.writeQueue = this.writeQueue.then(async () => {
      const prev = this.lastHashes.get(table) || new Map<string, string>();
      const { upserts, deletes, nextHashes } = diffTableSnapshots(prev, snapshotRows);
      if (upserts.length === 0 && deletes.length === 0) return;

      const ops: AnyBulkWriteOperation<Document>[] = [];
      for (const u of upserts) {
        ops.push({
          replaceOne: {
            filter: { _id: u.id as Document['_id'] },
            replacement: u.doc,
            upsert: true,
          },
        });
      }
      if (deletes.length > 0) {
        ops.push({
          deleteMany: {
            filter: { _id: { $in: deletes as Array<Document['_id']> } },
          },
        });
      }

      try {
        await mongoDb.collection<Document>(table).bulkWrite(ops, { ordered: true });
        this.lastHashes.set(table, nextHashes);
        this.lastWriteError = null;
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        this.lastWriteError = error;
        console.error(`[MongoDB sync error] table=${table}:`, error.message);
      }
    });
  }

  async flush(): Promise<void> {
    await this.writeQueue;
    if (this.lastWriteError) {
      const err = this.lastWriteError;
      this.lastWriteError = null;
      throw err;
    }
  }

  async close(): Promise<void> {
    try {
      await this.writeQueue;
    } catch {
      // ignore flush error during shutdown
    }
    this.connected = false;
    if (this.client) {
      await this.client.close().catch(() => {});
      this.client = null;
    }
    this.mongoDb = null;
    this.memDb = null;
  }
}
