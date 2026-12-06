(() => {
  const builds = new URLSearchParams(window.location.search).getAll('build');
  const controls = [
    document.querySelector('#galaxy-download-button'),
    document.querySelector('#galaxy-download-details'),
  ];
  if (!builds.length) {
    for (const control of controls) control.hidden = false;
    return;
  }

  const [raw] = builds;
  const installed = Number(raw);
  const valid = builds.length === 1 && /^[1-9][0-9]{0,9}$/.test(raw) && installed <= 2_147_483_647;
  const published = Number(document.querySelector('#galaxy-published-build').textContent);
  const status = document.querySelector('#galaxy-update-status');
  status.hidden = false;

  if (valid && installed < published) {
    for (const control of controls) control.hidden = false;
    status.textContent = 'A public update is available.';
  } else {
    const heading = document.querySelector('#galaxy-release-heading');
    heading.textContent = valid ? 'Latest release' : 'Galaxy release';
    for (const control of controls) control.remove();
    status.textContent = valid ? 'No newer public update is available.' : 'This update link could not verify your installed build.';
  }
})();
