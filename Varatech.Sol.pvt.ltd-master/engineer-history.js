const router = require('express').Router();
const path = require('node:path');
const { Planning, Dcr, Voucher, mongoose } = require('./mongoose');
const paymentVoucher = require('./voucher-pdf');

// Only server-authenticated identity fields participate in ownership checks.
router.use((req, res, next) => {
  const { name, employee_code } = req.session.user;
  if (!name || !employee_code) return res.sendStatus(403);
  res.locals.owner = { employee: name, employee_code, deleted_at: null };
  next();
});

function history(Model, fields) {
  return async (req, res) => {
    const page = Math.max(1, Math.min(1000000, parseInt(req.query.page, 10) || 1));
    const limit = 15;
    const owner = res.locals.owner;
    const filter = Model === Planning ? Planning.forEmployee(owner) : owner;
    const [total, rows] = await Promise.all([
      Model.countDocuments(filter),
      Model.find(filter).select('number date description status ' + fields)
        .sort({ date: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean()
    ]);
    res.json({ rows, total, page, limit, name: owner.employee, code: owner.employee_code });
  };
}

router.get('/planning', history(Planning, 'location'));
router.get('/dcr', history(Dcr, 'location customer_name work_detail time_spent'));
router.get('/vouchers', history(Voucher, 'amount approval_status project_name expense_head bill_available'));

router.get('/vouchers/:id/:file', async (req, res) => {
  const { id, file } = req.params;
  if (!mongoose.isObjectIdOrHexString(id)) return res.sendStatus(404);
  const row = await Voucher.findOne({ ...res.locals.owner, _id: id }).lean();
  if (!row) return res.sendStatus(404);
  if (file === 'pdf') {
    const pdf = paymentVoucher(row);
    res.attachment('Payment-Voucher-' + row.number.replace(/[^a-zA-Z0-9_-]/g, '-') + '.pdf');
    pdf.pipe(res);
    pdf.end();
    return;
  }
  if (file !== 'bill' || !row.bill_available ||
      !/^\/uploads\/[\w-]+\.(pdf|jpe?g|png)$/i.test(row.bill_path)) return res.sendStatus(404);
  res.download(path.join(__dirname, 'public', row.bill_path));
});

module.exports = router;