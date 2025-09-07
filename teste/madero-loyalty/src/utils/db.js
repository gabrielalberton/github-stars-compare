const path = require('path');
const fs = require('fs');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');

const dbPath = path.join(__dirname, '..', 'db', 'data.sqlite');

function getDb() {
  return new sqlite3.Database(dbPath);
}

async function initDb() {
  const dir = path.join(__dirname, '..', 'db');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const db = getDb();
  await run(db, `
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      is_admin INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL,
      points INTEGER DEFAULT 0,
      amount REAL DEFAULT 0,
      description TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS rewards (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      points_cost INTEGER NOT NULL,
      active INTEGER DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS redemptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      reward_id TEXT NOT NULL,
      points_spent INTEGER NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY(reward_id) REFERENCES rewards(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      points_per_brl REAL DEFAULT 1.0,
      cashback_percent REAL DEFAULT 5.0
    );
  `);

  // Seed settings and admin
  const settings = await get(db, 'SELECT * FROM settings WHERE id = 1');
  if (!settings) {
    await run(db, 'INSERT INTO settings (id, points_per_brl, cashback_percent) VALUES (1, 1.0, 5.0)');
  }
  const admin = await get(db, 'SELECT * FROM users WHERE email = ?', ['admin@madero.com']);
  if (!admin) {
    const hash = await bcrypt.hash('admin123', 10);
    const { v4: uuid } = require('uuid');
    await run(db, 'INSERT INTO users (id, name, email, password_hash, is_admin) VALUES (?, ?, ?, ?, 1)', [uuid(), 'Admin', 'admin@madero.com', hash]);
    // Seed rewards
    await run(db, 'INSERT OR IGNORE INTO rewards (id, name, description, points_cost, active) VALUES (?, ?, ?, ?, 1)', [uuid(), 'Cheeseburger Clássico', 'Delicioso burger Madero', 800]);
    await run(db, 'INSERT OR IGNORE INTO rewards (id, name, description, points_cost, active) VALUES (?, ?, ?, ?, 1)', [uuid(), 'Milkshake', 'Milkshake cremoso', 600]);
    await run(db, 'INSERT OR IGNORE INTO rewards (id, name, description, points_cost, active) VALUES (?, ?, ?, ?, 1)', [uuid(), 'Combo Burger + Refri', 'Combo especial', 1200]);
  }
  db.close();
}

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.exec('BEGIN');
    db.run(sql, params, function (err) {
      if (err) {
        db.exec('ROLLBACK');
        reject(err);
      } else {
        db.exec('COMMIT');
        resolve(this);
      }
    });
  });
}

function all(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

function get(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
  });
}

module.exports = { getDb, initDb, run, all, get };

