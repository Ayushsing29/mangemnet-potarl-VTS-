const { Router } = require('express');
const { Planning, nextNumber } = require('./mongoose');

module.exports = function dailyPlanning({ employeeDirectory, wrap, fail, ok }) {
  const router = Router();
  router.param('date', (req, res, next, date) => {
    const parsed = new Date(date + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(parsed) || !parsed.toISOString().startsWith(date))
      return next(fail(400, 'Choose a valid planning date.'));
    next();
  });

  router.get('/:date', wrap(async (req, res) => {
    const { date } = req.params;
    const [people, plans] = await Promise.all([
      employeeDirectory(),
      Planning.find({ date, deleted_at: null }).select('employee employee_code location daily_key status').lean()
    ]);
    const assignments = new Map(plans.map(row => [row.daily_key, row]));
    const rows = people.map(({ name, employee_code }) => {
      const saved = assignments.get(date + ':' + employee_code);
      return { name, employee_code, location: saved?.location || '', status: saved?.status || 'Unplanned' };
    });
    ok(res, { rows, previous: plans.filter(plan => !plan.daily_key) });
  }));

  router.put('/:date', wrap(async (req, res) => {
    const { date } = req.params;
    const rows = req.body?.rows;
    if (!Array.isArray(rows) || !rows.length) throw fail(400, 'No assignments to save.');
    const people = new Map((await employeeDirectory()).map(p => [p.employee_code, p.name]));
    const seen = new Set();
    const updates = rows.map(({ employee_code, location, status } = {}) => {
      const employee = people.get(employee_code);
      if (!employee || seen.has(employee_code)) throw fail(400, 'Check employee codes and reload the date.');
      seen.add(employee_code);
      if (!['Unplanned', 'Planned'].includes(status) || typeof location !== 'string' || location.length > 200)
        throw fail(400, 'Check the status and location for ' + employee + '.');
      if (status === 'Planned' && !location.trim()) throw fail(400, 'Enter a location for ' + employee + '.');
      return {
        daily_key: date + ':' + employee_code, date, employee, employee_code,
        location: location.trim(), status, description: 'Site assignment',
        assignees: [{ employee, employee_code }], updated_at: new Date(), deleted_at: null
      };
    });
    // Keep earlier shared visits separate from the day's other assignments.
    if (req.body.sourceId !== undefined) {
      const sourceId = req.body.sourceId;
      if (typeof sourceId !== 'string' || !/^[a-f0-9]{24}$/i.test(sourceId)) throw fail(400, 'Invalid plan.');
      const source = await Planning.findOne({ _id: sourceId, date, deleted_at: null, daily_key: { $exists: false } });
      if (!source) throw fail(409, 'This plan changed. Reopen Planning and try again.');
      const groups = new Map();
      for (const row of updates) {
        if (!row.location) continue;
        const key = JSON.stringify([row.status, row.location]);
        if (!groups.has(key)) groups.set(key, { location: row.location, status: row.status, assignees: [] });
        groups.get(key).assignees.push(...row.assignees);
      }
      if (!groups.size) throw fail(400, 'Enter a location for at least one employee.');
      const visits = [...groups.values()];
      for (const visit of visits) {
        visit.employee = visit.assignees.map(p => p.employee).join(', ');
        visit.employee_code = visit.assignees.map(p => p.employee_code).join(', ');
      }
      // Employees at the same site keep sharing one plan number.
      Object.assign(source, visits.shift(), { updated_at: new Date() });
      await source.save();
      for (const visit of visits) {
        await Planning.create({ ...visit, date, number: await nextNumber('PL', date), description: source.description });
      }
      return ok(res, { saved: groups.size });
    }
    const existing = await Planning.find({ date, daily_key: { $exists: true } }).select('daily_key').lean();
    const keys = new Set(existing.map(r => r.daily_key));
    const writes = [];
    for (const row of updates) {
      const update = { $set: row };
      if (!keys.has(row.daily_key)) update.$setOnInsert = { number: await nextNumber('PL', date) };
      writes.push({ updateOne: { filter: { daily_key: row.daily_key }, update, upsert: !keys.has(row.daily_key) } });
    }
    await Planning.bulkWrite(writes);
    ok(res, { saved: writes.length });
  }));
  return router;
};