require('dotenv').config();
const express = require('express');
const path    = require('path');
const fs      = require('fs');
const multer  = require('multer');
const session = require('express-session');
const bcrypt  = require('bcryptjs');
const { Category, Option, Planning, Dcr, Voucher, nextNumber, seedIfEmpty } = require('./mongoose');

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use('/assets', express.static(path.join(__dirname, 'public', 'assets')));

// ── Session / Auth setup ─────────────────────────────────────────────────────
const SESSION_SECRET = process.env.SESSION_SECRET || require('node:crypto').randomBytes(32).toString('hex');
app.use(session({
  name: 'vt_session',
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 1000 * 60 * 60 * 8, // 8 hours
  },
}));

// Configured accounts remain available alongside registered engineers.
// Passwords are stored as bcrypt hashes. Default credentials come from env vars.
const users = new Map();

function hashPassword(plain) {
  return bcrypt.hashSync(plain, 10);
}

function seedUsers() {
  const adminId = process.env.ADMIN_USERID || 'admin';
  const adminPw = process.env.ADMIN_PASSWORD || 'Admin@123';
  // ENGINEERS_JSON replaces the single local account when multiple engineers are configured.
  const engineers = process.env.ENGINEERS_JSON ? JSON.parse(process.env.ENGINEERS_JSON) : [{
    userid: process.env.ENGINEER_USERID || 'engineer',
    password: process.env.ENGINEER_PASSWORD || 'Engineer@123',
    name: process.env.ENGINEER_NAME || 'Engineer User',
    employee_code: process.env.ENGINEER_CODE || process.env.ENGINEER_USERID || 'engineer',
  }];
  const production = process.env.NODE_ENV === 'production';
  if (production && adminPw === 'Admin@123') throw new Error('Configure ADMIN_PASSWORD');
  users.set(adminId, {
    userid: adminId, password: hashPassword(adminPw), role: 'admin', name: 'System Administrator',
  });
  const codes = new Set();
  for (const { userid, password, name, employee_code } of engineers) {
    if (![userid, password, name, employee_code].every(v => typeof v === 'string' && v.trim()) ||
        users.has(userid.trim()) || codes.has(employee_code.trim().toLowerCase()) ||
        bcrypt.truncates(password) || (production && password === 'Engineer@123')) {
      throw new Error('Check engineer credentials, unique user IDs and employee codes');
    }
    codes.add(employee_code.trim().toLowerCase());
    users.set(userid.trim(), {
      userid: userid.trim(), password: hashPassword(password), role: 'engineer',
      name: name.trim(), employee_code: employee_code.trim(),
    });
  }
}
seedUsers();
const { mongoose } = require('./mongoose');
const EngineerAccount = mongoose.models.EngineerAccount || mongoose.model('EngineerAccount', new mongoose.Schema({
  userid: { type: String, required: true, unique: true, lowercase: true },
  name: { type: String, required: true },
  employee_code: { type: String, required: true, unique: true },
  password: { type: String, required: true, select: false }
}, { timestamps: true }));

const configuredIds = new Set([...users.keys()].map(id => id.toLowerCase()));
const configuredCodes = new Set([...users.values()].map(user => user.employee_code?.toUpperCase()));

async function newEmployeeCode() {
  for (;;) {
    const code = 'ENG-' + require('node:crypto').randomBytes(8).toString('hex').toUpperCase();
    const filter = { employee_code: code };
    if (!configuredCodes.has(code) && !await Dcr.exists(filter) && !await Voucher.exists(filter)) return code;
  }
}

const configuredEngineers = [...users.values()].filter(u => u.role === 'engineer');
const employeeCollation = { locale: 'en', strength: 2 };

async function engineerByName(name) {
  const configured = configuredEngineers.filter(u => identityKey(u.name) === identityKey(name));
  const registered = await EngineerAccount.find({ name: name.trim() })
    .collation(employeeCollation).select('+password').limit(2).lean();
  const matches = [...configured, ...registered];
  if (matches.length !== 1) return null;
  return matches[0];
}

async function authenticateUser(userid, password, role) {
  let user = users.get(userid);
  if (!user && role === 'engineer') {
    const account = await EngineerAccount.findOne({ userid: userid.toLowerCase() }).select('+password').lean()
      || await engineerByName(userid);
    if (account) {
      const { userid, name, employee_code, password } = account;
      user = { userid, name, employee_code, password, role: 'engineer' };
    }
  }
  const hash = user?.password || users.values().next().value.password;
  const valid = await bcrypt.compare(password, hash);
  if (!valid || user?.role !== role) return null;
  const { password: _, ...safeUser } = user;
  return safeUser;
}

/* ═══════════════════════════════════════════════════════════
   AUTH MIDDLEWARE
════════════════════════════════════════════════════════════*/
function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ success: false, error: { message: 'Authentication required' } });
  }
  next();
}

function requireRole(allowedRoles) {
  return (req, res, next) => {
    if (!req.session || !req.session.user) {
      return res.status(401).json({ success: false, error: { message: 'Authentication required' } });
    }
    if (!allowedRoles.includes(req.session.user.role)) {
      return res.status(403).json({ success: false, error: { message: 'Insufficient permissions' } });
    }
    next();
  };
}

/* ═══════════════════════════════════════════════════════════
   AUTH ROUTES
════════════════════════════════════════════════════════════*/
const fail = (status, message) => Object.assign(new Error(message), { status });
const ok   = (res, data, meta, status = 200) => res.status(status).json({ success: true, data, meta });
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

app.get('/signup', (req, res) => {
  if (req.session.user) return res.redirect('/');
  res.sendFile(path.join(__dirname, 'public', 'signup.html'));
});

app.post('/api/auth/signup', wrap(async (req, res) => {
  const { name, userid, password, confirm, role, employee_code } = req.body || {};
  if (req.session.user || (role && role !== 'engineer') || employee_code !== undefined)
    throw fail(403, 'Only new engineer accounts can be registered.');
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 120 || /[<>]/.test(name))
    throw fail(400, 'Enter your full name.');
  if (typeof userid !== 'string' || !/^[a-zA-Z0-9_.-]{3,40}$/.test(userid.trim()))
    throw fail(400, 'Use 3 to 40 letters, digits, dots, underscores or hyphens for your user ID.');
  if (typeof password !== 'string' || password.trim().length < 10 || bcrypt.truncates(password))
    throw fail(400, 'Use at least 10 characters and at most 72 bytes for your password.');
  if (password !== confirm) throw fail(400, 'Passwords do not match.');
  const id = userid.trim().toLowerCase();
  const duplicate = 'This user ID is taken. Choose another one.';
  if (configuredIds.has(id) || await EngineerAccount.exists({ userid: id })) throw fail(409, duplicate);
  try {
    const account = await EngineerAccount.create({
      userid: id, name: name.trim(), employee_code: await newEmployeeCode(),
      password: await bcrypt.hash(password, 12)
    });
    res.status(201).json({ success: true, userid: id, employee_code: account.employee_code });
  } catch (err) {
    if (err.code === 11000) throw fail(409, duplicate);
    throw err;
  }
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const { userid, password, role } = req.body || {};
  if (typeof userid !== 'string' || !userid.trim() || typeof password !== 'string' ||
      !password || !['admin', 'engineer'].includes(role)) {
    return res.status(400).json({ success: false, error: { message: 'User ID, password, and role are required' } });
  }
  if (bcrypt.truncates(password)) {
    return res.status(400).json({ success: false, error: { message: 'Password exceeds 72 bytes' } });
  }
  const user = await authenticateUser(userid.trim(), password, role);
  if (!user) {
    return res.status(401).json({ success: false, error: { message: 'Invalid User ID, password, or role' } });
  }
  req.session.regenerate((err) => {
    if (err) {
      return res.status(500).json({ success: false, error: { message: 'Session error' } });
    }
    req.session.user = user;
    res.json({ success: true, role: user.role, user });
  });
}));

app.get('/api/auth/session', (req, res) => {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ success: false, error: { message: 'Not authenticated' } });
  }
  res.json({ success: true, user: req.session.user });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  req.session.destroy((err) => {
    if (err) return res.sendStatus(500);
    res.clearCookie('vt_session');
    res.json({ success: true });
  });
});

/* ═══════════════════════════════════════════════════════════
   PROTECTED PAGE ROUTES
════════════════════════════════════════════════════════════*/
function authPage(requiredRole) {
  return (req, res, next) => {
    if (!req.session || !req.session.user) {
      return res.redirect('/login');
    }
    if (requiredRole && req.session.user.role !== requiredRole) {
      return res.status(403).send('<h2>Access Denied</h2><p>You do not have permission to view this page.</p><a href="/login">Login</a>');
    }
    next();
  };
}

app.get(['/login', '/login.html'], (req, res) => {
  if (req.session && req.session.user) {
    return res.redirect(req.session.user.role === 'admin' ? '/admin-dashboard' : '/engineer-dashboard');
  }
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.get(['/admin-dashboard', '/index.html'], authPage('admin'), (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get(['/engineer-dashboard', '/engineer-dashboard.html'], authPage('engineer'), (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'engineer-dashboard.html'));
});

app.get('/', (req, res) => {
  if (req.session && req.session.user) {
    return res.redirect(req.session.user.role === 'admin' ? '/admin-dashboard' : '/engineer-dashboard');
  }
  res.redirect('/login');
});


// ── File upload setup ──────────────────────────────────────────────────────
const uploadDir = process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
  ? '/tmp/uploads'
  : path.join(__dirname, 'public', 'uploads');
app.use('/uploads', requireRole(['admin']), express.static(uploadDir));
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext  = path.extname(file.originalname).toLowerCase();
    const safe = Date.now() + '-' + Math.random().toString(36).slice(2) + ext;
    cb(null, safe);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },   // 10 MB
  fileFilter: (req, file, cb) => {
    const allowed = ['.pdf', '.jpg', '.jpeg', '.png'];
    const ext = path.extname(file.originalname).toLowerCase();
    cb(allowed.includes(ext) ? null : new Error('Only PDF, JPG and PNG files are allowed'), allowed.includes(ext));
  },
});

// ── Helpers ────────────────────────────────────────────────────────────────

function toObj(doc) {
  if (!doc) return null;
  const o = doc.toObject ? doc.toObject({ virtuals: false }) : { ...doc };
  o.id = o._id;
  return o;
}

// ── Resource config ────────────────────────────────────────────────────────
const EXPENSE_HEADS = [
  'Conveyance / Fuel Expense',
  'Office / General Expense',
  'Travel Expense – Fare',
  'Entertainment Expense (Food)',
  'Other Expense',
];

const resources = {
  planning: {
    Model:    Planning,
    prefix:   () => 'PL',
    statuses: ['Pending', 'On-site', 'Leave'],
    extra:    [],
  },
  dcr: {
    Model:    Dcr,
    prefix:   () => 'DCR',
    statuses: ['Pending', 'On-site', 'Leave'],
    extra:    ['planning_id'],
  },
  vouchers: {
    Model:    Voucher,
    prefix:   b => ({ Receipt: 'RV', Payment: 'PV', Journal: 'JV' })[b.type] || 'EV',
    extra:    ['type', 'dcr_id'],
  },
};

async function createExpense(data, action) {
  data.approval_status = action === 'submit' ? 'Submitted' : 'Draft';
  data.number = await nextNumber('EV', data.date);

  data.approval_history = [{
    action: action === 'submit' ? 'Submitted' : 'Saved as Draft',
    by:     data.employee || 'Employee',
    at:     new Date(),
  }];

  return Voucher.create(data);
}

app.get('/api/dashboard', requireAuth, wrap(async (req, res) => {
  const { role, name, employee_code } = req.session.user;
  const admin = role === 'admin';
  if (!admin && (role !== 'engineer' || !name || !employee_code)) return res.sendStatus(403);
  const scope = admin ? { deleted_at: null } : { deleted_at: null, employee: name, employee_code };
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const upcoming = { ...(admin ? { ...scope, status: { $ne: 'Unplanned' } } : Planning.forEmployee(scope)), date: { $gte: today } };
  const [reports, plans, vouchers, schedule, registered] = await Promise.all([
    Dcr.countDocuments({ ...scope, date: today }),
    Planning.countDocuments(upcoming),
    Voucher.countDocuments({ ...scope, status: 'Active', approval_status: { $in: ['Submitted', 'Pending Approval'] } }),
    Planning.find(upcoming).sort({ date: 1, _id: -1 }).limit(5)
      .select(admin ? 'date description employee employee_code location status -_id' : 'date description location status -_id').lean(),
    admin ? EngineerAccount.countDocuments() : null
  ]);
  if (!admin) {
    for (const plan of schedule) Object.assign(plan, { employee: name, employee_code });
  }
  res.json({ name, today, reports, plans, vouchers, schedule,
    engineers: admin ? registered + configuredEngineers.length : undefined });
}));

const engineer = require('./engineer-history');
app.use('/api/my', requireRole(['engineer']), engineer);
app.use('/api', requireRole(['admin']));

async function employeeDirectory() {
  const registered = await EngineerAccount.find().select('name userid employee_code -_id').lean();
  const configured = configuredEngineers.map(({ name, userid, employee_code }) =>
    ({ name, userid, employee_code, configured: true }));
  return [...configured, ...registered].sort((a, b) => a.name.localeCompare(b.name));
}

app.get('/api/engineers', wrap(async (req, res) => {
  ok(res, await employeeDirectory());
}));

app.use('/api/daily-planning', require('./daily-planning')({ employeeDirectory, wrap, fail, ok }));



app.post('/api/engineers', wrap(async (req, res) => {
  const { name, employee_code, password, userid } = req.body || {};
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 120 || /[<>]/.test(name))
    throw fail(400, 'Enter the employee name.');
  if (typeof employee_code !== 'string' || !/^[a-zA-Z0-9_.-]{1,40}$/.test(employee_code.trim()))
    throw fail(400, 'Use letters, digits, dots, underscores or hyphens for the employee code.');
  const code = employee_code.trim();
  const id = (typeof userid === 'string' && userid.trim() || code).toLowerCase();
  if (!/^[a-z0-9_.-]{1,40}$/.test(id)) throw fail(400, 'Enter a valid user ID.');
  if (typeof password !== 'string' || password.trim().length < 10 || bcrypt.truncates(password))
    throw fail(400, 'Use at least 10 characters and at most 72 bytes for the password.');
  if (configuredCodes.has(code.toUpperCase()) ||
      await EngineerAccount.exists({ employee_code: code }).collation(employeeCollation))
    throw fail(409, 'This employee code is already assigned.');
  if (configuredIds.has(id) || await EngineerAccount.exists({ userid: id }))
    throw fail(409, 'This user ID is taken. Enter a different user ID.');
  const employee = name.trim();
  const mismatched = { employee_code: code, employee: { $ne: employee } };
  if (await Dcr.exists(mismatched) || await Voucher.exists(mismatched))
    throw fail(409, 'This code has history under another name. Verify the name and code.');
  try {
    await EngineerAccount.create({ name: employee, employee_code: code, userid: id,
      password: await bcrypt.hash(password, 12) });
    ok(res, { name: employee, employee_code: code, userid: id }, undefined, 201);
  } catch (error) {
    if (error.code === 11000) throw fail(409, 'This employee code or user ID is already assigned.');
    throw error;
  }
}));

app.patch('/api/engineers/:userid/password', wrap(async (req, res) => {
  const id = String(req.params.userid || '').trim().toLowerCase();
  const { password } = req.body || {};
  if (!/^[a-z0-9_.-]{1,40}$/.test(id))
    throw fail(400, 'Enter a valid user ID.');
  if (typeof password !== 'string' || password.trim().length < 10 || bcrypt.truncates(password))
    throw fail(400, 'Use at least 10 characters and at most 72 bytes for the password.');
  if (configuredIds.has(id))
    throw fail(400, 'Configured engineer passwords must be changed in the environment configuration.');
  const account = await EngineerAccount.findOne({ userid: id }).select('+password');
  if (!account) throw fail(404, 'Engineer account not found.');
  account.password = await bcrypt.hash(password, 12);
  await account.save();
  ok(res, { userid: id });
}));

engineer.get('/form-options', (req, res) => {
  res.json({ name: res.locals.owner.employee, code: res.locals.owner.employee_code,
    statuses: resources.dcr.statuses, heads: EXPENSE_HEADS });
});

engineer.post('/dcr', wrap(async (req, res) => {
  const data = await validate('dcr', { ...req.body, ...res.locals.owner, planning_id: null });
  data.number = await nextNumber('DCR', data.date);
  const doc = await Dcr.create(data);
  ok(res, { number: doc.number }, undefined, 201);
}));

engineer.post('/vouchers', (req, res, next) => {
  upload.single('bill')(req, res, err => {
    if (err) return next(fail(400, 'Choose a PDF, JPG or PNG file up to 10 MB.'));
    next();
  });
}, wrap(async (req, res) => {
  let saved = false;
  try {
    // Only a file uploaded with this submission may be attached.
    const data = validateExpenseBody({
      ...req.body, ...res.locals.owner, manager_name: '',
      bill_path: req.file ? '/uploads/' + req.file.filename : '',
      bill_filename: req.file?.originalname
    });
    if (req.file && !data.bill_available) throw fail(400, 'Select Yes to attach a bill.');
    const report = await Dcr.findOne({ ...res.locals.owner, date: data.date })
      .sort({ _id: -1 }).select('_id').lean();
    if (!report) throw fail(409, 'Save your DCR for this expense date first.');
    data.dcr_id = report._id;
    const doc = await createExpense(data, 'submit');
    saved = true;
    ok(res, { number: doc.number }, undefined, 201);
  } finally {
    if (!saved && req.file) await fs.promises.unlink(req.file.path);
  }
}));

const identityKey = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
const dcrMessage = 'Save a DCR for this employee and expense date before submitting a voucher.';

async function matchingDcr(data) {
  const name = identityKey(data.employee);
  const code = identityKey(data.employee_code);
  if (!name || !code || !/^\d{4}-\d{2}-\d{2}$/.test(data.date)) return null;
  const reports = await Dcr.find({ date: data.date, deleted_at: null })
    .select('employee employee_code number').sort({ _id: -1 }).lean();
  const sameName = reports.filter(r => identityKey(r.employee) === name);
  return sameName.find(r => identityKey(r.employee_code) === code)
    || sameName.find(r => !identityKey(r.employee_code));
}

async function linkDcr(data, requestedId) {
  const report = await matchingDcr(data);
  if (!report) throw fail(409, dcrMessage);
  if (requestedId && String(report._id) !== String(requestedId))
    throw fail(409, 'The matching DCR changed. Check the employee and date again.');
  data.dcr_id = report._id;
}

app.post('/api/expense-vouchers/check-dcr', wrap(async (req, res) => {
  const report = await matchingDcr(req.body);
  ok(res, report ? { id: report._id, number: report.number } : null);
}));

// ── Validation ─────────────────────────────────────────────────────────────
async function validate(name, body = {}) {
  const r = resources[name];
  const out = {};

  // date
  const date = String(body.date || '');
  const parsed = new Date(date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(parsed) || !parsed.toISOString().startsWith(date))
    throw fail(400, 'Enter a valid date');
  out.date = date;

  // description
  out.description = String(body.description || '').trim();
  if (!out.description) throw fail(400, 'Description is required');

  // amount (vouchers only)
  if (name === 'vouchers') {
    out.amount = Math.round(Number(body.amount) * 100) / 100;
    if (!(out.amount > 0) || !isFinite(out.amount)) throw fail(400, 'Amount must be greater than 0');
  }

  if (name === 'planning') {
    let codes = body.employee_codes;
    if (codes === undefined) {
      const code = body.employee_code || (await engineerByName(String(body.employee || '')))?.employee_code;
      codes = [code];
    }
    if (!Array.isArray(codes) || !codes.length ||
        codes.some(code => typeof code !== 'string' || !code.trim())) {
      throw fail(400, 'Select at least one employee.');
    }
    codes = [...new Set(codes.map(code => code.trim()))];
    const registered = await EngineerAccount.find({ employee_code: { $in: codes } })
      .select('name employee_code').lean();
    const names = new Map([...configuredEngineers, ...registered].map(p => [p.employee_code, p.name]));
    out.assignees = codes.map(employee_code => {
      const employee = names.get(employee_code);
      if (!employee) throw fail(400, 'Choose employees from the current directory.');
      return { employee, employee_code };
    });
    // Keep the admin list, search, and DCR picker compatible with single-person plans.
    out.employee_code = codes.join(', ');
    body = { ...body, employee: out.assignees.map(p => p.employee).join(', ') };
  }

  // status / employee / location
  if (r.statuses) {
    if (!r.statuses.includes(body.status)) throw fail(400, 'Choose a valid status');
    out.status = body.status;
    for (const key of ['employee', 'location']) {
      out[key] = String(body[key] || '').trim();
      if (!out[key]) throw fail(400, `${key === 'employee' ? 'Employee name' : 'Location'} is required`);
    }
  } else {
    out.employee = String(body.employee || '').trim();
  }

  // DCR-only fields
  if (name === 'dcr') {
    out.employee_code = String(body.employee_code || '').trim();
    if (!out.employee_code || out.employee_code.length > 40) throw fail(400, 'Enter a valid employee code');
    for (const key of ['left_house_time', 'customer_name', 'time_spent', 'reached_home', 'work_detail', 'team_member']) {
      out[key] = String(body[key] || '').trim();
    }
  }

  // type (voucher)
  if (r.extra.includes('type')) {
    out.employee_code = String(body.employee_code || '').trim();
    await linkDcr(out, body.dcr_id);
    if (!['Receipt', 'Payment', 'Journal'].includes(body.type)) throw fail(400, 'Choose a voucher type');
    out.type = body.type;
  }

  if (r.extra.includes('planning_id')) {
    out.planning_id = body.planning_id || null;
    if (out.planning_id && !await Planning.exists({ _id: out.planning_id, deleted_at: null, status: { $ne: 'Unplanned' } }))
      throw fail(400, 'Linked planning record not found');
  }

  return out;
}

// ── Expense Voucher: validate extended fields ──────────────────────────────
function validateExpenseBody(body) {
  const out = {};

  const date = String(body.date || '');
  const parsed = new Date(date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(parsed) || parsed.toISOString().slice(0, 10) !== date)
    throw fail(400, 'Enter a valid expense date');
  out.date = date;

  out.description = String(body.description || '').trim();
  if (!out.description) throw fail(400, 'Description is required');

  out.employee      = String(body.employee || '').trim();
  out.employee_code = String(body.employee_code || '').trim();
  if (!out.employee || !out.employee_code) throw fail(400, 'Employee name and code are required');
  if (out.employee.length > 120 || out.employee_code.length > 40)
    throw fail(400, 'Employee name or code is too long');
  out.project_name  = String(body.project_name || '').trim();
  out.memo          = String(body.memo || '').trim();
  out.manager_name  = String(body.manager_name || '').trim();

  const head = String(body.expense_head || '').trim();
  if (!EXPENSE_HEADS.includes(head)) throw fail(400, 'Invalid expense category');
  out.expense_head = head;
  if (!out.project_name) throw fail(400, 'Project name is required');
  if (![true, false, 'true', 'false'].includes(body.bill_available))
    throw fail(400, 'Select Yes or No for Bill');

  out.bill_available = body.bill_available === 'true' || body.bill_available === true;

  out.bill_path = out.bill_filename = null;
  if (out.bill_available) {
    const bill = String(body.bill_path || '');
    if (!/^\/uploads\/[\w-]+\.(pdf|jpe?g|png)$/i.test(bill) ||
        !fs.existsSync(path.join(uploadDir, path.basename(bill))))
      throw fail(400, 'Upload a bill document when Bill is Yes.');
    out.bill_path = bill;
    out.bill_filename = String(body.bill_filename || path.basename(bill));
  }

  // Mileage uses the same fixed rates under every expense head.
  if (head === 'Conveyance / Fuel Expense' || body.vehicle_type || body.distance_km) {
    if (!['Car', 'Bike'].includes(body.vehicle_type))
      throw fail(400, 'Select Car or Bike');

    out.vehicle_type = body.vehicle_type;
    const km = Number(body.distance_km);
    if (!(km > 0) || !isFinite(km))
      throw fail(400, 'Distance must be greater than 0');

    out.distance_km = km;
    const rate = out.vehicle_type === 'Car' ? 8 : 3;
    out.calculated_amount = Math.round(km * rate * 100) / 100;
    out.amount = out.calculated_amount;
    if (!(out.amount > 0) || !Number.isFinite(out.amount))
      throw fail(400, 'Invalid calculated amount');
  } else {
    out.vehicle_type = null;
    out.distance_km = out.calculated_amount = null;
    // Other expense heads still accept a manually entered amount.
    out.amount = Math.round(Number(body.amount) * 100) / 100;
    if (!(out.amount > 0) || !isFinite(out.amount))
      throw fail(400, 'Amount must be greater than 0');
  }

  // Travel
  if (head === 'Travel Expense (Fare)') {
    out.travel_from = String(body.travel_from || '').trim();
    out.travel_to   = String(body.travel_to   || '').trim();
    out.travel_mode = String(body.travel_mode  || '').trim();
  }

  // Fuel
  if (head === 'Fuel Expense') {
    out.fuel_type   = String(body.fuel_type   || '').trim();
    const lit = parseFloat(body.fuel_litres);
    out.fuel_litres = isFinite(lit) && lit > 0 ? lit : null;
  }

  // Type defaulted for expense vouchers
  out.type = 'Payment';

  return out;
}

// ── Dropdowns ──────────────────────────────────────────────────────────────
app.get('/api/dropdowns/:code', wrap(async (req, res) => {
  const cat = await Category.findOne({ code: req.params.code });
  if (!cat) return ok(res, []);
  const opts = await Option.find({ category_id: cat._id, is_active: true }).sort({ label: 1 });
  ok(res, opts.map(o => ({ id: o._id, label: o.label })));
}));

app.post('/api/dropdowns/:code', wrap(async (req, res) => {
  const cat = await Category.findOne({ code: req.params.code });
  const label = String(req.body?.label || '').trim();
  if (!cat || !label) throw fail(400, 'Category code and label are required');
  const opt = await Option.create({ category_id: cat._id, label });
  ok(res, { id: opt._id, label: opt.label }, undefined, 201);
}));

app.put('/api/dropdown-options/:id', wrap(async (req, res) => {
  const label = String(req.body?.label || '').trim();
  if (!label) throw fail(400, 'Label is required');
  const opt = await Option.findByIdAndUpdate(req.params.id, { label }, { returnDocument: 'after' });
  if (!opt) throw fail(404, 'Option not found');
  ok(res, { id: opt._id, label: opt.label });
}));

app.delete('/api/dropdown-options/:id', wrap(async (req, res) => {
  const opt = await Option.findByIdAndUpdate(req.params.id, { is_active: false }, { returnDocument: 'after' });
  if (!opt) throw fail(404, 'Option not found');
  ok(res, null);
}));

// ── Bill Upload ────────────────────────────────────────────────────────────
app.post('/api/vouchers/upload-bill', upload.single('bill'), wrap(async (req, res) => {
  if (!req.file) throw fail(400, 'No file uploaded');
  ok(res, {
    bill_path:     '/uploads/' + req.file.filename,
    bill_filename: req.file.originalname,
  }, undefined, 201);
}));

// ── Expense Voucher: Create ────────────────────────────────────────────────
app.post('/api/expense-vouchers', wrap(async (req, res) => {
  const data = validateExpenseBody(req.body);
  await linkDcr(data, req.body.dcr_id);
  const doc = await createExpense(data, req.body.action);
  ok(res, toObj(doc), undefined, 201);
}));

// ── Expense Voucher: Update ────────────────────────────────────────────────
app.put('/api/expense-vouchers/:id', wrap(async (req, res) => {
  const old = await Voucher.findOne({ _id: req.params.id, deleted_at: null });
  if (!old) throw fail(404, 'Voucher not found');
  if (old.status === 'Cancelled') throw fail(409, 'A cancelled voucher cannot be edited');
  if (['Approved', 'Rejected'].includes(old.approval_status))
    throw fail(409, `Voucher is already ${old.approval_status} and cannot be edited`);

  const data = validateExpenseBody(req.body);
  await linkDcr(data, req.body.dcr_id);
  const action = String(req.body.action || 'draft');

  if (old.approval_status !== 'Draft' && action !== 'submit')
    throw fail(409, 'Only draft vouchers can be re-saved without submitting');

  data.approval_status = action === 'submit' ? 'Submitted' : 'Draft';
  data.updated_at = new Date();

  const event = {
    action: action === 'submit' ? 'Submitted' : 'Updated',
    by:     data.employee || 'Employee',
    at:     new Date(),
  };

  await Voucher.findByIdAndUpdate(old._id, {
    ...data,
    $push: { approval_history: event },
  });
  const updated = await Voucher.findById(old._id).lean();
  ok(res, { ...updated, id: updated._id });
}));

// ── Expense Voucher: Approve ───────────────────────────────────────────────
app.post('/api/expense-vouchers/:id/approve', wrap(async (req, res) => {
  const v = await Voucher.findOne({ _id: req.params.id, deleted_at: null });
  if (!v) throw fail(404, 'Voucher not found');
  if (!['Submitted', 'Pending Approval'].includes(v.approval_status))
    throw fail(409, 'Only submitted vouchers can be approved');

  const manager = String(req.body.manager_name || v.manager_name || 'Manager').trim();
  await Voucher.findByIdAndUpdate(v._id, {
    approval_status: 'Approved',
    manager_name: manager,
    updated_at: new Date(),
    $push: { approval_history: { action: 'Approved', by: manager, at: new Date(), note: req.body.note || '' } },
  });
  const updated = await Voucher.findById(v._id).lean();
  ok(res, { ...updated, id: updated._id });
}));

// ── Expense Voucher: Reject ────────────────────────────────────────────────
app.post('/api/expense-vouchers/:id/reject', wrap(async (req, res) => {
  const v = await Voucher.findOne({ _id: req.params.id, deleted_at: null });
  if (!v) throw fail(404, 'Voucher not found');
  if (!['Submitted', 'Pending Approval'].includes(v.approval_status))
    throw fail(409, 'Only submitted vouchers can be rejected');

  const reason  = String(req.body.reason || '').trim();
  if (!reason) throw fail(400, 'Rejection reason is required');
  const manager = String(req.body.manager_name || v.manager_name || 'Manager').trim();

  await Voucher.findByIdAndUpdate(v._id, {
    approval_status:  'Rejected',
    rejection_reason: reason,
    manager_name:     manager,
    updated_at:       new Date(),
    $push: { approval_history: { action: 'Rejected', by: manager, at: new Date(), note: reason } },
  });
  const updated = await Voucher.findById(v._id).lean();
  ok(res, { ...updated, id: updated._id });
}));

// ── Expense Voucher: List ──────────────────────────────────────────────────
app.get('/api/expense-vouchers', wrap(async (req, res) => {
  const filter = { deleted_at: null };
  const { search, approval_status, expense_head, from, to } = req.query;

  if (approval_status) filter.approval_status = String(approval_status);
  if (expense_head)    filter.expense_head     = String(expense_head);
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = String(from);
    if (to)   filter.date.$lte = String(to);
  }
  if (search) {
    const re = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = ['number', 'description', 'employee', 'project_name', 'memo'].map(f => ({ [f]: re }));
  }

  const page  = Math.max(1, parseInt(req.query.page)  || 1);
  const limit = Math.min(500, Math.max(1, parseInt(req.query.limit) || 10));

  const [total, rows] = await Promise.all([
    Voucher.countDocuments(filter),
    Voucher.find(filter).sort({ date: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
  ]);

  ok(res, rows.map(r => ({ ...r, id: r._id })), { page, limit, total });
}));

// ── Expense Voucher: Single ────────────────────────────────────────────────
app.get('/api/expense-vouchers/:id/pdf', wrap(async (req, res) => {
  const row = await Voucher.findOne({ _id: req.params.id, deleted_at: null }).lean();
  if (!row) throw fail(404, 'Voucher not found');
  const pdf = require('./voucher-pdf')(row);
  res.set('Cache-Control', 'private, no-store');
  res.attachment('Payment-Voucher-' + row.number.replace(/[^a-zA-Z0-9_-]/g, '-') + '.pdf');
  pdf.pipe(res);
  pdf.end();
}));

app.get('/api/expense-vouchers/:id', wrap(async (req, res) => {
  const row = await Voucher.findOne({ _id: req.params.id, deleted_at: null }).lean();
  if (!row) throw fail(404, 'Voucher not found');
  ok(res, { ...row, id: row._id });
}));

// ── Resource param check ───────────────────────────────────────────────────
app.param('resource', (req, res, next, name) => {
  if (!Object.hasOwn(resources, name)) return next(fail(404, 'Not found'));
  req.r = resources[name];
  next();
});

// ── List ───────────────────────────────────────────────────────────────────
app.get('/api/:resource', wrap(async (req, res) => {
  const filter = { deleted_at: null };
  const { search, status, type, from, to } = req.query;
  if (req.params.resource === 'planning' && req.query.includeDrafts !== 'true') filter.status = { $ne: 'Unplanned' };

  if (status) filter.status = String(status);
  if (type && req.params.resource === 'vouchers') filter.type = String(type);
  if (from || to) {
    filter.date = {};
    if (from) filter.date.$gte = String(from);
    if (to)   filter.date.$lte = String(to);
  }
  if (search) {
    const re = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const orFields = ['number', 'description'];
    if (req.r.statuses) orFields.push('employee', 'employee_code', 'location');
    filter.$or = orFields.map(f => ({ [f]: re }));
  }

  const page  = Math.max(1, parseInt(req.query.page) || 1);
  const limit = Math.min(500, Math.max(1, parseInt(req.query.limit) || 10));

  const [total, rows] = await Promise.all([
    req.r.Model.countDocuments(filter),
    req.r.Model.find(filter).sort({ date: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
  ]);

  ok(res, rows.map(r => ({ ...r, id: r._id })), { page, limit, total });
}));

// ── Single record ──────────────────────────────────────────────────────────
app.get('/api/:resource/:id', wrap(async (req, res) => {
  const row = await req.r.Model.findOne({ _id: req.params.id, deleted_at: null }).lean();
  if (!row) throw fail(404, 'Record not found');
  row.id = row._id;
  if (req.params.resource === 'dcr') {
    row.vouchers = (await Voucher.find({ dcr_id: row._id, status: 'Active' }).lean())
      .map(v => ({ ...v, id: v._id }));
  }
  ok(res, row);
}));

// ── Create ─────────────────────────────────────────────────────────────────
app.post('/api/:resource', wrap(async (req, res) => {
  const data = await validate(req.params.resource, req.body);
  data.number = await nextNumber(req.r.prefix(data), data.date);
  const doc = await req.r.Model.create(data);
  const created = await req.r.Model.findById(doc._id).lean();
  ok(res, { ...created, id: created._id }, undefined, 201);
}));

// ── Update ─────────────────────────────────────────────────────────────────
app.put('/api/:resource/:id', wrap(async (req, res) => {
  const old = await req.r.Model.findOne({ _id: req.params.id, deleted_at: null });
  if (!old) throw fail(404, 'Record not found');
  if (old.daily_key) throw fail(409, 'Edit this assignment in daily planning.');
  if (old.status === 'Cancelled') throw fail(409, 'A cancelled voucher cannot be edited');

  const data = await validate(req.params.resource, req.body);
  if (req.params.resource === 'dcr' &&
      (data.date !== old.date || identityKey(data.employee) !== identityKey(old.employee) ||
       (old.employee_code && identityKey(data.employee_code) !== identityKey(old.employee_code))) &&
      await Voucher.exists({ dcr_id: old._id, status: 'Active' }))
    throw fail(409, 'The employee and date cannot change while an active voucher uses this DCR.');
  if (data.type && data.type !== old.type)
    throw fail(409, 'Voucher type cannot change. Cancel it and create a new one.');

  data.updated_at = new Date();
  await req.r.Model.findByIdAndUpdate(old._id, data);
  const updated = await req.r.Model.findById(old._id).lean();
  ok(res, { ...updated, id: updated._id });
}));

// ── Hard delete (vouchers only) ────────────────────────────────────────────
app.delete('/api/vouchers/:id/delete', wrap(async (req, res) => {
  const row = await Voucher.findById(req.params.id);
  if (!row) throw fail(404, 'Voucher not found');
  // Delete associated bill file if present
  if (row.bill_path) {
    const filePath = path.join(__dirname, 'public', row.bill_path);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
  await Voucher.findByIdAndDelete(row._id);
  ok(res, null);
}));

// ── Soft delete / cancel ───────────────────────────────────────────────────
app.delete('/api/:resource/:id', wrap(async (req, res) => {
  const name = req.params.resource;
  const row  = await req.r.Model.findOne({ _id: req.params.id, deleted_at: null });
  if (!row) throw fail(404, 'Record not found');

  if (name === 'planning') {
    const linked = await Dcr.findOne({ planning_id: row._id, deleted_at: null });
    if (linked) throw fail(409, 'Remove or cancel the linked records first');
  }
  if (name === 'dcr') {
    const linked = await Voucher.findOne({ dcr_id: row._id, status: 'Active' });
    if (linked) throw fail(409, 'Remove or cancel the linked records first');
  }

  if (name === 'vouchers') {
    await Voucher.findByIdAndUpdate(row._id, { status: 'Cancelled' });
  } else {
    await req.r.Model.findByIdAndUpdate(row._id, { deleted_at: new Date() });
  }
  ok(res, null);
}));

// ── Error handler ──────────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  const duplicate = err.code === 11000 || /duplicate key/.test(err.message);
  const status    = duplicate ? 409 : err.status || 500;
  if (status === 500) console.error(err);
  res.status(status).json({ success: false, error: {
    message: duplicate ? 'This record already exists' : status === 500 ? 'Server error' : err.message,
  }});
});

// ── Start ──────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;

async function initializeDatabase() {
  await Promise.all([EngineerAccount.init(), Planning.init()]);
  await EngineerAccount.collection.createIndex({ employee_code: 1 }, {
    name: 'unique_employee_code_ci', unique: true, collation: employeeCollation
  });
  await seedIfEmpty();
}

if (require.main === module) {
  mongoose.connection.once('open', async () => {
    await initializeDatabase();
    app.listen(PORT, '0.0.0.0', () => console.log(`Listening on port ${PORT}`));
  });
} else {
  mongoose.connection.once('open', initializeDatabase);
}

module.exports = app;
