window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});

document.getElementById('logout').addEventListener('click', async function () {
  this.disabled = true;
  try {
    const response = await fetch('/api/auth/logout', { method: 'POST' });
    if (!response.ok && response.status !== 401) throw new Error();
    location.replace('/login');
  } catch {
    this.disabled = false;
    alert('Unable to log out. Please try again.');
  }
});