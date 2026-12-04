(() => {
  const builds = new URLSearchParams(window.location.search).getAll('build');
  if (!builds.length) return;

  const [raw] = builds;
  const installed = Number(raw);
  const valid = builds.length === 1 && /^[1-9][0-9]{0,15}$/.test(raw) && Number.isSafeInteger(installed);
  const published = Number(document.querySelector('#galaxy-published-build').textContent);
  const status = document.querySelector('#galaxy-update-status');

  if (valid && installed < published) {
    status.textContent = 'A public update is available.';
  } else {
    document.querySelector('#galaxy-release-heading').textContent = 'Latest public preview';
    document.querySelector('#galaxy-apk-download').remove();
    document.querySelector('#galaxy-install-instructions').remove();
    status.textContent = valid ? 'No newer public update is available.' : 'This update link could not verify your installed build.';
  }
  status.hidden = false;
})();
