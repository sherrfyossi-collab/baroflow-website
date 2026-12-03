if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      entry.target.classList.add('is-visible');
    }
  }, { threshold: 0.15 });
  for (const section of document.querySelectorAll('[data-reveal]')) observer.observe(section);
}

const viewer = document.querySelector('#screenshot-viewer');
if (viewer && typeof viewer.showModal === 'function') {
  const title = viewer.querySelector('h2');
  const image = viewer.querySelector('img');
  const original = viewer.querySelector('a');
  let opener;

  document.querySelectorAll('a[data-shot]').forEach(link => {
    link.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      opener = link;
      title.textContent = link.dataset.shot;
      image.alt = link.querySelector('img').alt;
      image.src = link.href;
      original.href = link.href;
      viewer.showModal();
    });
  });

  viewer.addEventListener('close', () => opener?.focus({ preventScroll: true }));
}
