import mysql from 'mysql2/promise';
import { config } from './config.js';

// MySQL 8 may send its login key in the clear. That is only safe when the database is on this machine.
const local = ['127.0.0.1', 'localhost', '::1'].includes(config.db.host);
export const pool = mysql.createPool({ ...config.db, allowPublicKeyRetrieval: local, connectionLimit: 8, charset: 'utf8mb4', supportBigNumbers: true });

export const q = async (sql, params = [], c = pool) => (await c.query(sql, params))[0];
export const one = async (sql, params, c) => (await q(sql, params, c))[0] || null;
export async function tx(fn) {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const r = await fn(c);
    await c.commit();
    return r;
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}
/** JSON columns come back parsed from MySQL and as text from MariaDB. */
export const j = v => (typeof v === 'string' ? JSON.parse(v) : v);

const migrations = [
  [
    `CREATE TABLE workspaces (id CHAR(36) PRIMARY KEY, created_at BIGINT NOT NULL, clock_offset BIGINT NOT NULL DEFAULT 0,
      next_no INT NOT NULL DEFAULT 1044, settings JSON NOT NULL, INDEX (created_at))`,
    `CREATE TABLE users (id BIGINT AUTO_INCREMENT PRIMARY KEY, ws CHAR(36) NOT NULL, role ENUM('employee','manager','coordinator','admin') NOT NULL,
      name VARCHAR(80) NOT NULL, email VARCHAR(160) NOT NULL, title VARCHAR(80) NOT NULL DEFAULT '', emp_no VARCHAR(20) NOT NULL DEFAULT '',
      dept VARCHAR(60) NOT NULL DEFAULT '', bu VARCHAR(60) NOT NULL DEFAULT '', cost_centre VARCHAR(20) NOT NULL DEFAULT '',
      manager_id BIGINT NULL, identity_enc TEXT NULL, UNIQUE (ws, email),
      FOREIGN KEY (ws) REFERENCES workspaces(id) ON DELETE CASCADE)`,
    `CREATE TABLE sessions (id CHAR(64) PRIMARY KEY, ws CHAR(36) NOT NULL, user_id BIGINT NOT NULL, expires_at BIGINT NOT NULL,
      FOREIGN KEY (ws) REFERENCES workspaces(id) ON DELETE CASCADE)`,
    `CREATE TABLE otps (email_hash CHAR(64) PRIMARY KEY, name VARCHAR(80) NOT NULL, code_hash CHAR(64) NOT NULL, tries INT NOT NULL DEFAULT 0, expires_at BIGINT NOT NULL)`,
    `CREATE TABLE applications (id BIGINT AUTO_INCREMENT PRIMARY KEY, ws CHAR(36) NOT NULL, code VARCHAR(16) NOT NULL, owner_id BIGINT NOT NULL,
      created_by BIGINT NOT NULL, type ENUM('Official','Personal') NOT NULL, country VARCHAR(8) NOT NULL, visa_type VARCHAR(20) NOT NULL,
      entry VARCHAR(20) NOT NULL, state VARCHAR(40) NOT NULL, from_date CHAR(10) NOT NULL, to_date CHAR(10) NOT NULL, purpose VARCHAR(300) NOT NULL DEFAULT '',
      travellers_enc MEDIUMTEXT NOT NULL, traveller_count INT NOT NULL, approval VARCHAR(16) NOT NULL, approver_role VARCHAR(16) NULL,
      decided_by VARCHAR(80) NULL, decision_note VARCHAR(400) NULL, visa_status VARCHAR(32) NOT NULL DEFAULT 'Pending', outcome VARCHAR(16) NULL,
      pay_mode VARCHAR(10) NULL, pay_ref VARCHAR(60) NULL, paid_at BIGINT NULL, slot JSON NULL, checklist_at BIGINT NULL,
      consent_at BIGINT NOT NULL, created_at BIGINT NOT NULL, UNIQUE (ws, code), INDEX (approval, created_at),
      FOREIGN KEY (ws) REFERENCES workspaces(id) ON DELETE CASCADE)`,
    `CREATE TABLE documents (app_id BIGINT NOT NULL, doc_key VARCHAR(24) NOT NULL, supplied TINYINT NOT NULL DEFAULT 0, verified TINYINT NOT NULL DEFAULT 0,
      source VARCHAR(24) NULL, fields_enc TEXT NULL, findings JSON NULL, checked_by VARCHAR(24) NULL, updated_at BIGINT NULL,
      PRIMARY KEY (app_id, doc_key), FOREIGN KEY (app_id) REFERENCES applications(id) ON DELETE CASCADE)`,
    `CREATE TABLE events (id BIGINT AUTO_INCREMENT PRIMARY KEY, ws CHAR(36) NOT NULL, app_code VARCHAR(16) NULL, actor VARCHAR(80) NOT NULL,
      is_agent TINYINT NOT NULL DEFAULT 0, text VARCHAR(600) NOT NULL, at BIGINT NOT NULL, INDEX (ws, id),
      FOREIGN KEY (ws) REFERENCES workspaces(id) ON DELETE CASCADE)`,
    `CREATE TABLE emails (id BIGINT AUTO_INCREMENT PRIMARY KEY, ws CHAR(36) NOT NULL, app_code VARCHAR(16) NULL, to_addr VARCHAR(160) NOT NULL,
      cc_addr VARCHAR(160) NULL, subject VARCHAR(200) NOT NULL, body TEXT NOT NULL, at BIGINT NOT NULL, INDEX (ws, id),
      FOREIGN KEY (ws) REFERENCES workspaces(id) ON DELETE CASCADE)`,
    `CREATE TABLE proposals (id BIGINT AUTO_INCREMENT PRIMARY KEY, ws CHAR(36) NOT NULL, app_code VARCHAR(16) NOT NULL, kind VARCHAR(16) NOT NULL,
      title VARCHAR(200) NOT NULL, detail VARCHAR(900) NOT NULL, payload JSON NOT NULL, state VARCHAR(12) NOT NULL DEFAULT 'waiting',
      decided_by VARCHAR(80) NULL, at BIGINT NOT NULL, INDEX (ws, state), FOREIGN KEY (ws) REFERENCES workspaces(id) ON DELETE CASCADE)`,
    `CREATE TABLE runs (id CHAR(36) PRIMARY KEY, ws CHAR(36) NOT NULL, user_id BIGINT NOT NULL, agent VARCHAR(24) NOT NULL, app_code VARCHAR(16) NULL,
      mode VARCHAR(8) NOT NULL, state VARCHAR(12) NOT NULL DEFAULT 'running', steps MEDIUMTEXT NOT NULL, result MEDIUMTEXT NULL, at BIGINT NOT NULL,
      INDEX (ws, at), FOREIGN KEY (ws) REFERENCES workspaces(id) ON DELETE CASCADE)`,
    `CREATE TABLE ai_usage (day CHAR(10) PRIMARY KEY, calls INT NOT NULL DEFAULT 0)`,
  ],
  [
    `ALTER TABLE users ADD company VARCHAR(80) NOT NULL DEFAULT 'Meridian Works Ltd', ADD last_login BIGINT NULL, ADD prev_login BIGINT NULL`,
    `INSERT IGNORE INTO documents (app_id, doc_key, findings) SELECT a.id, k.doc_key, '[]' FROM applications a JOIN (SELECT 'ppcopy' AS doc_key UNION SELECT 'deposits' UNION SELECT 'aadhaar') k`,
  ],
];

export async function migrate() {
  await q('CREATE TABLE IF NOT EXISTS schema_version (v INT PRIMARY KEY)');
  const v = (await one('SELECT MAX(v) AS v FROM schema_version')).v || 0;
  for (let i = v; i < migrations.length; i++) {
    for (const sql of migrations[i]) await q(sql.replace(/^CREATE TABLE (?!IF)/, 'CREATE TABLE IF NOT EXISTS '));
    await q('INSERT INTO schema_version VALUES (?)', [i + 1]);
  }
}
