/* Each claim slip is stamped once, when it comes into view. Without this script the stamps are simply there. */
(() => {
  const stamps = [...document.querySelectorAll('.verdicts .stamp')];
  if (!stamps.length || !('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.documentElement.classList.add('js');
  stamps.forEach((s) => s.classList.add('wait'));
  const seen = new IntersectionObserver((list) => {
    for (const { isIntersecting, target } of list) {
      if (!isIntersecting) continue;
      seen.unobserve(target);
      const i = stamps.indexOf(target);
      setTimeout(() => {
        target.classList.remove('wait');
        target.animate([{ scale: 1.9, opacity: 0 }, { scale: .94, opacity: 1, offset: .7 }, { scale: 1 }], { duration: 230, easing: 'ease-in' });
      }, 180 * (i % 4));
    }
  }, { rootMargin: '0px 0px -12% 0px' });
  stamps.forEach((s) => seen.observe(s));
})();
