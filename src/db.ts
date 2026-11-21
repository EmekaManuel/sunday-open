import { DatabaseSync } from 'node:sqlite';
import * as fs from 'node:fs';
import * as path from 'node:path';

export class SundayOpenDB {
  private db: DatabaseSync;

  constructor(dbPath: string = process.env.SQLITE_DB_PATH || './data/sunday_open_v2.db') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS oracle_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        token_address TEXT NOT NULL,
        ticker TEXT NOT NULL,
        price REAL NOT NULL,
        raw_answer TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        is_frozen INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dex_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        token_address TEXT NOT NULL,
        ticker TEXT NOT NULL,
        dex TEXT NOT NULL,
        pool_id TEXT NOT NULL,
        spot_price REAL NOT NULL,
        depth_2pct_usdc REAL NOT NULL,
        qualifies INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS state_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        label TEXT,
        state_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_state_ts ON state_snapshots(timestamp);

      CREATE TABLE IF NOT EXISTS perp_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        ticker TEXT NOT NULL,
        mark_price REAL NOT NULL,
        multiplier REAL NOT NULL,
        effective_price REAL NOT NULL
      );

      CREATE TABLE IF NOT EXISTS position_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        borrower TEXT NOT NULL,
        debt_usdc REAL NOT NULL,
        collateral_json TEXT NOT NULL,
        on_chain_hf REAL NOT NULL,
        shadow_hf REAL NOT NULL,
        is_liquidatable INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_oracle_ts ON oracle_snapshots(timestamp);
      CREATE INDEX IF NOT EXISTS idx_dex_ts ON dex_snapshots(timestamp);
      CREATE INDEX IF NOT EXISTS idx_perp_ts ON perp_snapshots(timestamp);
      CREATE INDEX IF NOT EXISTS idx_pos_ts ON position_snapshots(timestamp);
    `);
  }

  public recordOracle(entry: {
    timestamp: number;
    token_address: string;
    ticker: string;
    price: number;
    raw_answer: string;
    updated_at: number;
    is_frozen: number;
  }): void {
    const stmt = this.db.prepare(`
      INSERT INTO oracle_snapshots (timestamp, token_address, ticker, price, raw_answer, updated_at, is_frozen)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      entry.timestamp,
      entry.token_address,
      entry.ticker,
      entry.price,
      entry.raw_answer,
      entry.updated_at,
      entry.is_frozen
    );
  }

  public recordDex(entry: {
    timestamp: number;
    token_address: string;
    ticker: string;
    dex: string;
    pool_id: string;
    spot_price: number;
    depth_2pct_usdc: number;
    qualifies: number;
  }): void {
    const stmt = this.db.prepare(`
      INSERT INTO dex_snapshots (timestamp, token_address, ticker, dex, pool_id, spot_price, depth_2pct_usdc, qualifies)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      entry.timestamp,
      entry.token_address,
      entry.ticker,
      entry.dex,
      entry.pool_id,
      entry.spot_price,
      entry.depth_2pct_usdc,
      entry.qualifies
    );
  }

  public recordPerp(entry: {
    timestamp: number;
    ticker: string;
    mark_price: number;
    multiplier: number;
    effective_price: number;
  }): void {
    const stmt = this.db.prepare(`
      INSERT INTO perp_snapshots (timestamp, ticker, mark_price, multiplier, effective_price)
      VALUES (?, ?, ?, ?, ?)
    `);
    stmt.run(
      entry.timestamp,
      entry.ticker,
      entry.mark_price,
      entry.multiplier,
      entry.effective_price
    );
  }

  public recordPosition(entry: {
    timestamp: number;
    borrower: string;
    debt_usdc: number;
    collateral_json: string;
    on_chain_hf: number;
    shadow_hf: number;
    is_liquidatable: number;
  }): void {
    const stmt = this.db.prepare(`
      INSERT INTO position_snapshots (timestamp, borrower, debt_usdc, collateral_json, on_chain_hf, shadow_hf, is_liquidatable)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      entry.timestamp,
      entry.borrower,
      entry.debt_usdc,
      entry.collateral_json,
      entry.on_chain_hf,
      entry.shadow_hf,
      entry.is_liquidatable
    );
  }

  public getLatestPositions(): any[] {
    const stmt = this.db.prepare(`
      SELECT * FROM position_snapshots 
      WHERE timestamp = (SELECT MAX(timestamp) FROM position_snapshots)
      ORDER BY shadow_hf ASC
    `);
    return stmt.all();
  }

  /** Read-only helper for the server's history endpoint. */
  public query(sql: string, params: (string | number)[] = []): unknown[] {
    return this.db.prepare(sql).all(...params);
  }

  /** Qualifying-pool spot samples since `sinceSec` (unix), oldest first. Feeds the 30-minute TWAP. */
  public getDexSamples(sinceSec: number): { timestamp: number; ticker: string; dex: string; pool_id: string; spot_price: number }[] {
    return this.db
      .prepare('SELECT timestamp, ticker, dex, pool_id, spot_price FROM dex_snapshots WHERE timestamp >= ? AND qualifies = 1 ORDER BY timestamp')
      .all(sinceSec) as any;
  }

  public recordState(timestamp: number, label: string | null, stateJson: string): void {
    this.db
      .prepare('INSERT INTO state_snapshots (timestamp, label, state_json) VALUES (?, ?, ?)')
      .run(timestamp, label, stateJson);
  }

  public getStateSnapshots(label?: string): { timestamp: number; label: string | null; state_json: string }[] {
    return (label
      ? this.db.prepare('SELECT timestamp, label, state_json FROM state_snapshots WHERE label = ? ORDER BY timestamp').all(label)
      : this.db.prepare('SELECT timestamp, label, state_json FROM state_snapshots ORDER BY timestamp').all()) as any;
  }
}
