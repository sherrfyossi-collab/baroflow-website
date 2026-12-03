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
