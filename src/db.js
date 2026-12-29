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
  [
    `ALTER TABLE workspaces ADD kind VARCHAR(10) NOT NULL DEFAULT 'demo', ADD owner_id BIGINT NULL, ADD seen_at BIGINT NOT NULL DEFAULT 0`,
    `ALTER TABLE users MODIFY role ENUM('employee','manager','coordinator','admin','agent') NOT NULL, ADD cost_code VARCHAR(20) NOT NULL DEFAULT '', ADD active TINYINT NOT NULL DEFAULT 1,
      ADD notify_sms TINYINT NOT NULL DEFAULT 1, ADD notify_wa TINYINT NOT NULL DEFAULT 0, ADD invite_hash CHAR(64) NULL`,
    `ALTER TABLE sessions ADD acct BIGINT NULL`,
    `ALTER TABLE applications ADD answers JSON NULL, ADD members JSON NULL, ADD addons JSON NULL, ADD courier JSON NULL, ADD refund JSON NULL, ADD cancelled_at BIGINT NULL,
      ADD refusal VARCHAR(20) NULL, ADD pay_link VARCHAR(60) NULL, ADD closed_at BIGINT NULL`,
    `ALTER TABLE documents ADD file_id CHAR(36) NULL`,
    `ALTER TABLE emails ADD channel VARCHAR(10) NOT NULL DEFAULT 'email', ADD sent_at BIGINT NULL, ADD tries INT NOT NULL DEFAULT 0`,
    `CREATE TABLE companies (id BIGINT AUTO_INCREMENT PRIMARY KEY, ws CHAR(36) NOT NULL, name VARCHAR(80) NOT NULL, domains VARCHAR(300) NOT NULL DEFAULT '', join_code VARCHAR(12) NOT NULL,
      created_at BIGINT NOT NULL, UNIQUE (ws, name), UNIQUE (join_code), FOREIGN KEY (ws) REFERENCES workspaces(id) ON DELETE CASCADE)`,
    `CREATE TABLE accounts (email_hash CHAR(64) PRIMARY KEY, ws CHAR(36) NOT NULL, user_id BIGINT NOT NULL, pass_hash VARCHAR(200) NOT NULL, fails INT NOT NULL DEFAULT 0, locked_until BIGINT NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL, FOREIGN KEY (ws) REFERENCES workspaces(id) ON DELETE CASCADE, FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE)`,
    `CREATE TABLE signups (email_hash CHAR(64) PRIMARY KEY, data_enc TEXT NOT NULL, code_hash CHAR(64) NOT NULL, tries INT NOT NULL DEFAULT 0, expires_at BIGINT NOT NULL)`,
    `CREATE TABLE files (id CHAR(36) PRIMARY KEY, app_id BIGINT NOT NULL, doc_key VARCHAR(24) NOT NULL, media VARCHAR(40) NOT NULL, size INT NOT NULL, data LONGBLOB NOT NULL, at BIGINT NOT NULL,
      INDEX (app_id, doc_key), FOREIGN KEY (app_id) REFERENCES applications(id) ON DELETE CASCADE)`,
    `CREATE TABLE requests (id BIGINT AUTO_INCREMENT PRIMARY KEY, ws CHAR(36) NOT NULL, user_id BIGINT NOT NULL, kind VARCHAR(12) NOT NULL, text_enc TEXT NULL, reply VARCHAR(600) NULL,
      state VARCHAR(12) NOT NULL DEFAULT 'open', at BIGINT NOT NULL, closed_at BIGINT NULL, INDEX (ws, state), FOREIGN KEY (ws) REFERENCES workspaces(id) ON DELETE CASCADE)`,
    `CREATE TABLE api_keys (id BIGINT AUTO_INCREMENT PRIMARY KEY, ws CHAR(36) NOT NULL, user_id BIGINT NOT NULL, name VARCHAR(60) NOT NULL, tail CHAR(4) NOT NULL, key_hash CHAR(64) NOT NULL UNIQUE,
      created_at BIGINT NOT NULL, used_at BIGINT NULL, FOREIGN KEY (ws) REFERENCES workspaces(id) ON DELETE CASCADE, FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE)`,
    `INSERT IGNORE INTO companies (ws, name, domains, join_code, created_at) SELECT ws, company, 'example.com', UPPER(SUBSTRING(SHA2(CONCAT(ws, company, RAND()), 256), 1, 10)), 0 FROM users WHERE company<>'' GROUP BY ws, company`,
    `UPDATE workspaces SET seen_at=created_at WHERE seen_at=0`,
    `DROP TABLE IF EXISTS otps`,
  ],
  [
    `ALTER TABLE workspaces ADD rev BIGINT NOT NULL DEFAULT 0, ADD shared TINYINT NOT NULL DEFAULT 0`,
    `ALTER TABLE sessions ADD seen_at BIGINT NOT NULL DEFAULT 0, ADD dev CHAR(64) NULL, ADD device VARCHAR(10) NOT NULL DEFAULT 'laptop'`,
    `ALTER TABLE files ADD dev CHAR(64) NULL`,
    `ALTER TABLE runs ADD dev CHAR(64) NULL`,
    // The product changed its name, so application numbers now start with VV.
    `UPDATE applications SET code=REPLACE(code,'VL-','VV-') WHERE code LIKE 'VL-%'`,
    ...['events', 'emails', 'proposals', 'runs'].map(t => `UPDATE ${t} SET app_code=REPLACE(app_code,'VL-','VV-') WHERE app_code LIKE 'VL-%'`),
    `UPDATE events SET text=REPLACE(text,'VL-','VV-') WHERE text LIKE '%VL-%'`,
    `UPDATE emails SET subject=REPLACE(subject,'VL-','VV-'), body=REPLACE(REPLACE(body,'VL-','VV-'),'Visaloom','Visavara') WHERE subject LIKE '%VL-%' OR body LIKE '%VL-%' OR body LIKE '%Visaloom%'`,
    `UPDATE documents SET checked_by='IntelliAadhi' WHERE checked_by='Live AI'`,
    `UPDATE documents SET source=REPLACE(source,'VL-','VV-') WHERE source LIKE '%VL-%'`,
    `CREATE TABLE followers (dev CHAR(64) PRIMARY KEY, ws CHAR(36) NOT NULL, user_id BIGINT NOT NULL, email_enc TEXT NOT NULL, code_hash CHAR(64) NOT NULL, tries INT NOT NULL DEFAULT 0, ok TINYINT NOT NULL DEFAULT 0,
      sent INT NOT NULL DEFAULT 0, last_id BIGINT NOT NULL DEFAULT 0, expires_at BIGINT NOT NULL, FOREIGN KEY (ws) REFERENCES workspaces(id) ON DELETE CASCADE)`,
  ],
];

export async function migrate() {
  await q('CREATE TABLE IF NOT EXISTS schema_version (v INT PRIMARY KEY)');
  const v = (await one('SELECT MAX(v) AS v FROM schema_version')).v || 0;
  for (let i = v; i < migrations.length; i++) {
    for (const sql of migrations[i]) {
      // A restart in the middle of an upgrade runs it again, so a column that is already there is fine.
      try { await q(sql.replace(/^CREATE TABLE (?!IF)/, 'CREATE TABLE IF NOT EXISTS ')); } catch (e) { if (e.errno !== 1060) throw e; }
    }
    await q('INSERT INTO schema_version VALUES (?)', [i + 1]);
  }
}
