require('dotenv').config();
const mongoose = require('mongoose');

// ── Connection ─────────────────────────────────────────────────────────────
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/dcr-app';

mongoose.connect(MONGODB_URI)
  .then(() => {
    mongoose.connectionError = null;
    console.log('MongoDB connected:', MONGODB_URI);
  })
  .catch(err => {
    mongoose.connectionError = err;
    console.error('MongoDB connection error:', err.message);
    if (!process.env.AWS_LAMBDA_FUNCTION_NAME) process.exit(1);
  });

// ── Shared sub-fields ──────────────────────────────────────────────────────
const audit = {
  created_by: { type: Number, default: 1 },
  created_at: { type: Date, default: Date.now },
  updated_at: { type: Date },
  deleted_at: { type: Date, default: null },
};

// ── Category ───────────────────────────────────────────────────────────────
const categorySchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true },
  name: { type: String, required: true },
});
const Category = mongoose.model('Category', categorySchema);

// ── Option (dropdown item) ─────────────────────────────────────────────────
const optionSchema = new mongoose.Schema({
  category_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', required: true },
  label:       { type: String, required: true },
  is_active:   { type: Boolean, default: true },
});
optionSchema.index({ category_id: 1, label: 1 }, { unique: true });
const Option = mongoose.model('Option', optionSchema);

// ── Sequence (auto-number per prefix/year) ─────────────────────────────────
const sequenceSchema = new mongoose.Schema({
  key:  { type: String, required: true, unique: true },
  last: { type: Number, required: true, default: 0 },
});
const Sequence = mongoose.model('Sequence', sequenceSchema);

// ── Planning ───────────────────────────────────────────────────────────────
const planningSchema = new mongoose.Schema({
  daily_key: { type: String, unique: true, sparse: true },
  assignees: [{ _id: false, employee: String, employee_code: String }],
  employee_code: { type: String, default: '' },
  number:      { type: String, required: true, unique: true },
  date:        { type: String, required: true },   // stored as YYYY-MM-DD string
  description: { type: String, required: true },
  amount:      { type: Number },
  status:      { type: String, enum: ['Pending', 'On-site', 'Leave', 'Planned', 'Unplanned'], required: true },
  employee:    { type: String, default: '' },
  location:    { type: String, default: '' },
  ...audit,
});
// Older plans store just one employee at the top level.
planningSchema.statics.forEmployee = function ({ employee, employee_code }) {
  return {
    deleted_at: null, status: { $ne: 'Unplanned' },
    $or: [
      { assignees: { $elemMatch: { employee, employee_code } } },
      { 'assignees.0': { $exists: false }, employee, employee_code }
    ]
  };
};
const Planning = mongoose.model('Planning', planningSchema);

// ── DCR ────────────────────────────────────────────────────────────────────
const dcrSchema = new mongoose.Schema({
  employee_code:   { type: String, default: '' },
  number:          { type: String, required: true, unique: true },
  date:            { type: String, required: true },
  description:     { type: String, required: true },
  planning_id:     { type: mongoose.Schema.Types.ObjectId, ref: 'Planning', default: null },

  status:          { type: String, enum: ['Pending', 'On-site', 'Leave'], required: true },
  employee:        { type: String, default: '' },
  location:        { type: String, default: '' },
  left_house_time: { type: String, default: '' },
  customer_name:   { type: String, default: '' },
  time_spent:      { type: String, default: '' },
  reached_home:    { type: String, default: '' },
  work_detail:     { type: String, default: '' },
  team_member:     { type: String, default: '' },
  ...audit,
});
const Dcr = mongoose.model('Dcr', dcrSchema);

// ── Vouchers ───────────────────────────────────────────────────────────────
const approvalEventSchema = new mongoose.Schema({
  action:     { type: String },   // Submitted, Approved, Rejected, Recalled
  by:         { type: String },
  at:         { type: Date, default: Date.now },
  note:       { type: String },
}, { _id: false });

const voucherSchema = new mongoose.Schema({
  // Core
  number:      { type: String, required: true, unique: true },
  date:        { type: String, required: true },
  description: { type: String, required: true },
  type:        { type: String, enum: ['Receipt', 'Payment', 'Journal'], required: true },
  dcr_id:      { type: mongoose.Schema.Types.ObjectId, ref: 'Dcr', default: null },
  amount:      { type: Number, required: true, min: 0.01 },
  status:      { type: String, enum: ['Active', 'Cancelled'], default: 'Active' },
  employee:    { type: String, default: '' },

  // Expense fields
  expense_head:    { type: String, enum: ['Conveyance / Fuel Expense','Office / General Expense','Travel Expense – Fare','Entertainment Expense (Food)','Other Expense'], default: null },
  bill_available:  { type: Boolean, default: false },
  bill_path:       { type: String, default: null },   // relative path under /uploads/
  bill_filename:   { type: String, default: null },   // original filename for display
  project_name:    { type: String, default: '' },
  memo:            { type: String, default: '' },
  employee_code:   { type: String, default: '' },
  manager_name:    { type: String, default: '' },

  // Conveyance-specific
  vehicle_type:      { type: String, enum: ['Car', 'Bike', null], default: null },
  distance_km:       { type: Number, default: null },
  calculated_amount: { type: Number, default: null },

  // Travel-specific
  travel_from:   { type: String, default: '' },
  travel_to:     { type: String, default: '' },
  travel_mode:   { type: String, default: '' },

  // Fuel-specific
  fuel_type:     { type: String, default: '' },
  fuel_litres:   { type: Number, default: null },

  // Approval workflow
  approval_status:   { type: String, enum: ['Draft','Submitted','Pending Approval','Approved','Rejected'], default: 'Draft' },
  rejection_reason:  { type: String, default: '' },
  approval_history:  { type: [approvalEventSchema], default: [] },

  ...audit,
});
const Voucher = mongoose.model('Voucher', voucherSchema);

// ── Auto-increment helper ──────────────────────────────────────────────────
// Financial year: April–March.  Returns e.g. "PL/2026-27/0001"
async function nextNumber(prefix, date) {
  const [y, m] = date.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  const key = `${prefix}/${start}-${String(start + 1).slice(2)}`;
  const seq = await Sequence.findOneAndUpdate(
    { key },
    { $inc: { last: 1 } },
    { upsert: true, returnDocument: 'after' }
  );
  return `${key}/${String(seq.last).padStart(4, '0')}`;
}

// ── Seed default data (runs once on empty DB) ─────────────────────────────
async function seedIfEmpty() {
  const exists = await Planning.findOne();
  if (exists) return;

  const plNum = await nextNumber('PL', '2026-12-01');
  const pl = await Planning.create({
    number: plNum, date: '2026-12-01',
    description: 'Quarterly office supplies',
    status: 'Pending', employee: 'Ravi Patel', location: 'Surat',
  });

  const dcrNum = await nextNumber('DCR', '2026-12-05');
  const dcr = await Dcr.create({
    number: dcrNum, date: '2026-12-05',
    description: 'Stationery purchase',
    planning_id: pl._id, status: 'On-site',
    employee: 'Priya Shah', location: 'Bharuch',
  });

  const vNum = await nextNumber('PV', '2026-12-06');
  await Voucher.create({
    number: vNum, date: '2026-12-06',
    description: 'Paid stationery supplier', type: 'Payment',
    dcr_id: dcr._id, amount: 8500,
  });

  console.log('Seeded default data');
}

module.exports = { mongoose, Category, Option, Sequence, Planning, Dcr, Voucher, nextNumber, seedIfEmpty };
