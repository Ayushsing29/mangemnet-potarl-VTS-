async function renderWelcome(container) {
  const home = document.createElement('div');
  home.className = 'welcome';
  home.textContent = 'Loading dashboard…';
  container.replaceChildren(home);
  function element(parent, tag, text, className) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    parent.append(el);
    return el;
  }
  function link(parent, target, label, style) {
    const anchor = element(parent, 'a', label, style);
    anchor.href = '#' + target;
    return anchor;
  }
  function dateLabel(value, options) {
    return new Date(value + 'T00:00:00').toLocaleDateString('en-IN', options);
  }
  try {
    const response = await fetch('/api/dashboard');
    if (response.status === 401) return location.replace('/login');
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (!home.isConnected) return;
    const admin = data.engineers !== undefined;
    home.replaceChildren();
    const hero = element(home, 'section', undefined, 'welcome-hero');
    element(hero, 'div', dateLabel(data.today, { weekday:'long', day:'numeric', month:'long', year:'numeric' }), 'welcome-date');
    element(hero, 'h2', 'Welcome, ' + data.name);
    const actions = element(hero, 'div', undefined, 'welcome-actions');
    link(actions, admin ? 'planning' : 'dcr', admin ? 'Manage planning' : 'New DCR');
    link(actions, admin ? 'engineers' : 'vouchers', admin ? 'Manage engineers' : 'New voucher');

    const metrics = element(home, 'div', undefined, 'welcome-metrics');
    function metric(target, label, count) {
      const card = link(metrics, target);
      element(card, 'span', label);
      element(card, 'strong', count.toLocaleString('en-IN'));
    }
    metric('dcr', 'DCRs today', data.reports);
    metric('planning', 'Upcoming plans', data.plans);
    metric('vouchers', 'Vouchers awaiting review', data.vouchers);
    if (admin) metric('engineers', 'Engineers', data.engineers);

    const schedule = element(home, 'section', undefined, 'welcome-schedule');
    const heading = element(schedule, 'div', undefined, 'welcome-heading');
    element(heading, 'h3', 'Today and upcoming');
    link(heading, 'planning', 'View all plans →');
    if (!data.schedule.length) {
      element(schedule, 'p', admin ? 'No plans scheduled for today or later.' : 'You have no upcoming assignments.');
    }
    for (const plan of data.schedule) {
      const row = element(schedule, 'div', undefined, 'welcome-plan');
      element(row, 'strong', plan.date === data.today ? 'Today' :
        dateLabel(plan.date, { day:'numeric', month:'short', year:'numeric' }));
      const info = element(row, 'div');
      element(info, 'b', plan.description);
      element(info, 'div', [admin && plan.employee, admin && plan.employee_code, plan.location].filter(Boolean).join(' · '));
      element(row, 'span', plan.status);
    }
  } catch {
    home.textContent = 'Unable to load your dashboard. ';
    element(home, 'button', 'Try again').onclick = () => renderWelcome(container);
  }
}