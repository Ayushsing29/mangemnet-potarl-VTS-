async function renderEngineerHome(container) {
  const home = document.createElement('div');
  home.className = 'engineer-home';
  home.textContent = 'Loading your day…';
  container.replaceChildren(home);

  function add(parent, tag, text, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = text ?? '';
    parent.append(node);
    return node;
  }

  async function read(path) {
    const response = await fetch('/api/' + path);
    if ([401, 403].includes(response.status)) location.replace('/login');
    if (!response.ok) throw new Error();
    return response.json();
  }

  const date = (value, options = { day:'numeric', month:'short' }) =>
    new Date(value + 'T00:00:00').toLocaleDateString('en-IN', options);

  try {
    const [summary, reports, vouchers] = await Promise.all([
      read('dashboard'), read('my/dcr'), read('my/vouchers')
    ]);
    if (!home.isConnected) return;
    home.innerHTML = `
      <div class="day-title">
        <div><small>MY WORKDAY</small><h2></h2></div>
        <time></time>
      </div>
      <div class="day-layout">
        <section class="agenda">
          <div class="day-heading"><h3>My schedule</h3><a href="#planning">All plans →</a></div>
          <div class="appointments"></div>
        </section>
        <section class="day-actions">
          <h3>Quick actions</h3>
          <a href="#dcr"><span>＋</span> New DCR</a>
          <p class="report-count"></p>
          <a href="#vouchers"><span>＋</span> New voucher</a>
          <p class="review-count"></p>
        </section>
      </div>
      <section class="recent-work">
        <div class="day-heading"><h3>Recent records</h3>
          <div><a href="#dcr-history">DCR history</a><a href="#vouchers-history">Voucher history</a></div>
        </div>
        <div class="recent-list"></div>
      </section>`;
    const get = selector => home.querySelector(selector);
    get('h2').textContent = 'Welcome, ' + summary.name;
    get('time').textContent = date(summary.today, {weekday:'long', day:'numeric', month:'long', year:'numeric'});
    get('.report-count').textContent = summary.reports
      ? summary.reports + (summary.reports === 1 ? ' DCR saved today' : ' DCRs saved today')
      : 'No DCR saved today';
    get('.review-count').textContent = summary.vouchers === 1
      ? '1 voucher awaiting review' : summary.vouchers + ' vouchers awaiting review';

    const agenda = get('.appointments');
    if (!summary.schedule.length) {
      add(agenda, 'strong', 'No upcoming assignments');
      add(agenda, 'p', 'Plans assigned to you by Admin will appear here.');
    }
    for (const plan of summary.schedule) {
      const row = add(agenda, 'div', '', 'appointment');
      const when = add(row, 'div', '', 'day-stamp');
      add(when, 'b', plan.date.slice(-2));
      add(when, 'small', date(plan.date, {month:'short'}));
      const info = add(row, 'div');
      add(info, 'small', (plan.date === summary.today ? 'Today · ' : '') + plan.status);
      add(info, 'strong', plan.description);
      add(info, 'div', plan.location);
    }

    const records = [...reports.rows.map(row => ({ ...row, kind:'DCR' })),
      ...vouchers.rows.map(row => ({ ...row, kind:'Voucher' }))]
      .sort((a,b) => b.date.localeCompare(a.date) || b._id.localeCompare(a._id)).slice(0,5);
    const list = get('.recent-list');
    if (!records.length) add(list, 'p', 'Your saved DCRs and vouchers will appear here.');
    for (const record of records) {
      const row = add(list, 'div', '', 'recent-entry');
      const expense = record.kind === 'Voucher';
      add(row, 'small', record.kind);
      const info = add(row, 'div');
      add(info, 'strong', record.description);
      add(info, 'div', record.number + ' · ' + date(record.date, {day:'numeric',month:'short',year:'numeric'}));
      if (expense) add(row, 'b', currency.format(record.amount));
      add(row, 'span', expense && record.status !== 'Cancelled' ? record.approval_status : record.status);
    }
  } catch {
    home.textContent = 'Could not load your workday. ';
    add(home, 'button', 'Retry').onclick = () => renderEngineerHome(container);
  }
}