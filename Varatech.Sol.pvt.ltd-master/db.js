const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(__dirname + '/data.db');

const common = `created_by INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT, deleted_at TEXT`;

db.exec(`
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS categories(id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS options(id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id),
  label TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1, UNIQUE(category_id,label));
CREATE TABLE IF NOT EXISTS planning(id INTEGER PRIMARY KEY, number TEXT UNIQUE NOT NULL,
  date TEXT NOT NULL, description TEXT NOT NULL, category_id INTEGER NOT NULL REFERENCES options(id),
  amount REAL NOT NULL CHECK(amount>0), status TEXT NOT NULL CHECK(status IN('Pending','Approved','Completed')), ${common});
CREATE TABLE IF NOT EXISTS dcr(id INTEGER PRIMARY KEY, number TEXT UNIQUE NOT NULL,
  date TEXT NOT NULL, description TEXT NOT NULL, category_id INTEGER NOT NULL REFERENCES options(id),
  planning_id INTEGER REFERENCES planning(id), amount REAL NOT NULL CHECK(amount>0),
  status TEXT NOT NULL CHECK(status IN('Open','Closed')), ${common});
CREATE TABLE IF NOT EXISTS vouchers(id INTEGER PRIMARY KEY, number TEXT UNIQUE NOT NULL,
  date TEXT NOT NULL, description TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN('Receipt','Payment','Journal')),
  dcr_id INTEGER REFERENCES dcr(id), amount REAL NOT NULL CHECK(amount>0),
  status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN('Active','Cancelled')), ${common});
CREATE UNIQUE INDEX IF NOT EXISTS no_duplicate_voucher
  ON vouchers(ifnull(dcr_id,0), type, date, amount, lower(description)) WHERE status='Active';
CREATE TABLE IF NOT EXISTS sequences(key TEXT PRIMARY KEY, last INTEGER NOT NULL);
`);

// Add employee and location, and switch to the new statuses. Existing records are kept.
for (const t of ['planning', 'dcr']) {
  const cols = db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
  if (cols.includes('employee')) continue;
  const sql = db.prepare('SELECT sql FROM sqlite_master WHERE name=?').get(t).sql
    .replace(/CREATE TABLE "?\w+"?/, `CREATE TABLE ${t}_new`)
    .replace(/status TEXT NOT NULL CHECK\(status IN\([^)]*\)\)/,
      "status TEXT NOT NULL CHECK(status IN('Pending','On-site','Leave')), employee TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', old_status TEXT");
  const copy = cols.map(c => c === 'status' ? "'Pending'" : c);
  db.exec(`PRAGMA foreign_keys=OFF; BEGIN; ${sql};
    INSERT INTO ${t}_new(${cols},old_status) SELECT ${copy},status FROM ${t};
    DROP TABLE ${t}; ALTER TABLE ${t}_new RENAME TO ${t}; COMMIT; PRAGMA foreign_keys=ON;`);
}

// Add new DCR fields: left_house_time, customer_name, time_spent, reached_home, work_detail, team_member
{
  const cols = db.prepare(`PRAGMA table_info(dcr)`).all().map(c => c.name);
  const newCols = [
    ['left_house_time', "TEXT NOT NULL DEFAULT ''"],
    ['customer_name',   "TEXT NOT NULL DEFAULT ''"],
    ['time_spent',      "TEXT NOT NULL DEFAULT ''"],
    ['reached_home',    "TEXT NOT NULL DEFAULT ''"],
    ['work_detail',     "TEXT NOT NULL DEFAULT ''"],
    ['team_member',     "TEXT NOT NULL DEFAULT ''"],
  ];
  for (const [col, def] of newCols) {
    if (!cols.includes(col)) db.exec(`ALTER TABLE dcr ADD COLUMN ${col} ${def}`);
  }
}

// Make dcr.amount nullable (remove the NOT NULL + CHECK constraint)
{
  const sql = db.prepare('SELECT sql FROM sqlite_master WHERE name=?').get('dcr').sql;
  if (sql && sql.includes('amount REAL NOT NULL')) {
    const cols = db.prepare('PRAGMA table_info(dcr)').all().map(c => c.name);
    const newSql = sql
      .replace(/CREATE TABLE "?dcr"?/, 'CREATE TABLE dcr_new')
      .replace(/amount REAL NOT NULL CHECK\(amount>0\)/, 'amount REAL');
    db.exec(`PRAGMA foreign_keys=OFF; BEGIN;
      ${newSql};
      INSERT INTO dcr_new(${cols}) SELECT ${cols} FROM dcr;
      DROP TABLE dcr; ALTER TABLE dcr_new RENAME TO dcr;
      COMMIT; PRAGMA foreign_keys=ON;`);
  }
}

// Make planning.amount nullable (remove the NOT NULL + CHECK constraint)
{
  const sql = db.prepare('SELECT sql FROM sqlite_master WHERE name=?').get('planning').sql;
  if (sql && sql.includes('amount REAL NOT NULL')) {
    const cols = db.prepare('PRAGMA table_info(planning)').all().map(c => c.name);
    const newSql = sql
      .replace(/CREATE TABLE "?planning"?/, 'CREATE TABLE planning_new')
      .replace(/amount REAL NOT NULL CHECK\(amount>0\)/, 'amount REAL');
    db.exec(`PRAGMA foreign_keys=OFF; BEGIN;
      ${newSql};
      INSERT INTO planning_new(${cols}) SELECT ${cols} FROM planning;
      DROP TABLE planning; ALTER TABLE planning_new RENAME TO planning;
      COMMIT; PRAGMA foreign_keys=ON;`);
  }
}

// Add employee to vouchers
{
  const cols = db.prepare('PRAGMA table_info(vouchers)').all().map(c => c.name);
  if (!cols.includes('employee'))
    db.exec(`ALTER TABLE vouchers ADD COLUMN employee TEXT NOT NULL DEFAULT ''`);
}

// Financial year is April to March
function nextNumber(prefix, date) {
  const [y, m] = date.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  const key = `${prefix}/${start}-${String(start + 1).slice(2)}`;
  const { last } = db.prepare(`INSERT INTO sequences VALUES(?,1)
    ON CONFLICT(key) DO UPDATE SET last=last+1 RETURNING last`).get(key);
  return `${key}/${String(last).padStart(4, '0')}`;
}

if (!db.prepare('SELECT 1 FROM users').get()) {
  db.exec(`
  INSERT INTO users VALUES(1,'Admin','admin@example.com');
  INSERT INTO categories VALUES(1,'CATEGORY','Category');
  INSERT INTO options(id,category_id,label) VALUES(1,1,'Office'),(2,1,'Travel'),(3,1,'Maintenance');
  `);
  const add = (sql, prefix, date, ...v) => db.prepare(sql).run(nextNumber(prefix, date), date, ...v);
  add('INSERT INTO planning(number,date,description,category_id,amount,status,employee,location) VALUES(?,?,?,?,?,?,?,?)',
    'PL', '2026-12-01', 'Quarterly office supplies', 1, 25000, 'Pending', 'Ravi Patel', 'Surat');
  add('INSERT INTO dcr(number,date,description,category_id,planning_id,status,employee,location) VALUES(?,?,?,?,?,?,?,?)',
    'DCR', '2026-12-05', 'Stationery purchase', 1, 1, 'On-site', 'Priya Shah', 'Bharuch');
  add('INSERT INTO vouchers(number,date,description,type,dcr_id,amount) VALUES(?,?,?,?,?,?)',
    'PV', '2026-12-06', 'Paid stationery supplier', 'Payment', 1, 8500);
}

module.exports = { db, nextNumber };
