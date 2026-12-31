/* Polish interactions and GSAP ScrollTrigger motion.
   Never hides content in CSS; respects prefers-reduced-motion;
   never touches elements animated by script.js, lens.js or more.js. */
(() => {
  const doc = document.documentElement;
  const header = document.getElementById('site-header');
  const nav = document.getElementById('nav-menu');
  const toggle = header ? header.querySelector('.menu-toggle') : null;
  const toggleLabel = toggle ? toggle.querySelector('.menu-label') : null;
  const progressBar = header ? header.querySelector('.nav-progress') : null;
  const navLinks = nav ? [...nav.querySelectorAll('a[data-section]')] : [];
  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* ========================================================================
     1. NAVBAR: compact state, active section mark, scroll progress, phone menu
     ======================================================================== */

  const sections = navLinks
    .map((link) => ({
      id: link.dataset.section,
      link,
      el: document.getElementById(link.dataset.section),
    }))
    .filter((item) => item.el);

  let activeId = '';
  let compact = false;

  function setCurrentSection(id) {
    if (id === activeId) return;
    activeId = id;
    for (const item of sections) {
      const isCurrent = item.id === id;
      item.link.classList.toggle('is-current', isCurrent);
      if (isCurrent) item.link.setAttribute('aria-current', 'location');
      else item.link.removeAttribute('aria-current');
    }
  }

  function updateNavbar() {
    const y = window.scrollY || window.pageYOffset || 0;
    const shouldCompact = y > 56;
    if (header && shouldCompact !== compact) {
      compact = shouldCompact;
      header.classList.toggle('is-compact', compact);
    }

    if (progressBar && !reducedQuery.matches) {
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      const ratio = Math.min(1, Math.max(0, y / maxScroll));
      progressBar.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }

    if (sections.length) {
      const threshold = Math.max(110, window.innerHeight * 0.34);
      let current = '';
      for (const item of sections) {
        if (item.el.getBoundingClientRect().top <= threshold) {
          current = item.id;
        }
      }
      if (y + window.innerHeight >= doc.scrollHeight - 40) {
        current = sections[sections.length - 1].id;
      }
      setCurrentSection(current);
    }
  }

  let navTicking = false;
  function onScroll() {
    if (navTicking) return;
    navTicking = true;
    requestAnimationFrame(() => {
      navTicking = false;
      updateNavbar();
    });
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  window.addEventListener('hashchange', updateNavbar);
  updateNavbar();

  /* Accessible mobile menu */
  if (header && nav && toggle) {
    let menuOpen = false;
    const mobileQuery = window.matchMedia('(max-width: 920px)');

    const getFocusable = () => [
      ...nav.querySelectorAll('a[href], button:not([disabled])'),
      toggle,
    ];

    function setMenuOpen(next, returnFocus) {
      if (next === menuOpen) return;
      menuOpen = next;
      header.classList.toggle('menu-open', menuOpen);
      toggle.setAttribute('aria-expanded', String(menuOpen));
      toggle.setAttribute('aria-label', menuOpen ? 'Close menu' : 'Open menu');
      if (toggleLabel) toggleLabel.textContent = menuOpen ? 'Close' : 'Menu';

      if (menuOpen) {
        const firstLink = nav.querySelector('a[href]');
        if (firstLink) requestAnimationFrame(() => firstLink.focus({ preventScroll: true }));
      } else if (returnFocus) {
        toggle.focus({ preventScroll: true });
      }
    }

    toggle.addEventListener('click', () => {
      setMenuOpen(!menuOpen, false);
    });

    nav.addEventListener('click', (e) => {
      if (e.target.closest('a')) setMenuOpen(false, false);
    });

    document.addEventListener('keydown', (e) => {
      if (!menuOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        setMenuOpen(false, true);
        return;
      }
      if (e.key === 'Tab') {
        const focusable = getFocusable();
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    });

    document.addEventListener('click', (e) => {
      if (menuOpen && !header.contains(e.target)) {
        setMenuOpen(false, false);
      }
    });

    mobileQuery.addEventListener('change', (e) => {
      if (!e.matches && menuOpen) setMenuOpen(false, false);
    });
  }

  /* ========================================================================
     2. GSAP & SCROLLTRIGGER MOTION
     ======================================================================== */

  if (!window.gsap || !window.ScrollTrigger) return;

  const { gsap, ScrollTrigger } = window;
  try {
    gsap.registerPlugin(ScrollTrigger);
    ScrollTrigger.config({ ignoreMobileResize: true });
  } catch {
    return;
  }

  const mm = gsap.matchMedia();

  mm.add('(prefers-reduced-motion: no-preference)', () => {
    doc.classList.add('motion-ready');

    /* A. Scrubbed crossfade of fixed cutting-mat grounds by opacity only */
    const groundMap = [
      {
        layer: '.ground-roll',
        trigger: '.opening',
        start: () => 'top+=' + Math.round(window.innerHeight * 0.62) + ' top',
        end: () => 'top+=' + Math.round(window.innerHeight * 1.12) + ' top',
      },
      { layer: '.ground-lens', trigger: '#example', start: 'top 86%', end: 'top 16%' },
      { layer: '.ground-print', trigger: '#ask', start: 'top 86%', end: 'top 20%' },
      { layer: '.ground-claims', trigger: '#claims', start: 'top 86%', end: 'top 20%' },
      { layer: '.ground-result', trigger: '#result', start: 'top 86%', end: 'top 20%' },
      { layer: '.ground-sheet', trigger: '.sheet-wrap', start: 'top 88%', end: 'top 24%' },
    ];

    for (const cfg of groundMap) {
      const layer = document.querySelector(cfg.layer);
      const trigger = document.querySelector(cfg.trigger);
      if (!layer || !trigger) continue;
      gsap.fromTo(
        layer,
        { opacity: 0 },
        {
          opacity: 1,
          ease: 'none',
          scrollTrigger: {
            trigger,
            start: cfg.start,
            end: cfg.end,
            scrub: 0.45,
          },
        }
      );
    }

    /* B. Hero entrance (only near top of page) & hero hand-over */
    if ((window.scrollY || 0) < 48) {
      const introItems = gsap.utils.toArray('.opening .intro > *');
      if (introItems.length) {
        gsap.from(introItems, {
          y: 20,
          opacity: 0,
          duration: 0.68,
          stagger: 0.075,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
        });
      }
    }

    const heroCue = document.querySelector('.hero-cue');
    if (heroCue) {
      gsap.to(heroCue, {
        opacity: 0,
        y: 12,
        ease: 'none',
        scrollTrigger: {
          trigger: '.opening',
          start: 'top top',
          end: () => '+=' + Math.round(window.innerHeight * 0.34),
          scrub: true,
        },
      });
    }

    const heroSeam = document.querySelector('.hero-seam');
    if (heroSeam) {
      gsap.to(heroSeam, {
        opacity: 0.16,
        scaleX: 0.94,
        ease: 'none',
        scrollTrigger: {
          trigger: '.opening',
          start: () => 'top+=' + Math.round(window.innerHeight * 0.55) + ' top',
          end: () => 'top+=' + Math.round(window.innerHeight * 1.05) + ' top',
          scrub: true,
        },
      });
    }

    /* C. Section-edge hand-overs */
    gsap.utils.toArray('.section-seam').forEach((seam) => {
      const line = seam.querySelector('span');
      if (!line) return;
      gsap.fromTo(
        line,
        { scaleX: 0.14, opacity: 0.2 },
        {
          scaleX: 1,
          opacity: 1,
          ease: 'none',
          scrollTrigger: {
            trigger: seam,
            start: 'top 94%',
            end: 'top 42%',
            scrub: 0.35,
          },
        }
      );
    });

    /* D. Purposeful heading & lead arrivals (skip elements already above fold) */
    const headings = gsap.utils.toArray(
      '#h-print, #h-claims, #h-result, #h-scores, #h-how, #h-more, #h-checked, #h-not, #h-try'
    );
    headings.forEach((h) => {
      if (h.getBoundingClientRect().top < window.innerHeight * 0.85) return;
      gsap.from(h, {
        y: 22,
        opacity: 0,
        duration: 0.72,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
        scrollTrigger: {
          trigger: h,
          start: 'top 88%',
          once: true,
        },
      });
    });

    const leads = gsap.utils.toArray(
      '.ask > p, .claims-head > p, .result-head > p, .limits, .piece > div > p'
    );
    leads.forEach((p) => {
      if (p.getBoundingClientRect().top < window.innerHeight * 0.85) return;
      gsap.from(p, {
        y: 16,
        opacity: 0,
        duration: 0.64,
        delay: 0.06,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
        scrollTrigger: {
          trigger: p,
          start: 'top 90%',
          once: true,
        },
      });
    });

    /* Gentle structured list arrivals inside the long sheet */
    const listGroups = ['.more dl > div', '.figures li', '.not li'];
    listGroups.forEach((selector) => {
      const items = gsap.utils.toArray(selector);
      if (!items.length) return;
      const container = items[0].parentElement;
      if (!container || container.getBoundingClientRect().top < window.innerHeight * 0.8) return;
      gsap.from(items, {
        y: 16,
        opacity: 0,
        duration: 0.56,
        stagger: 0.07,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
        scrollTrigger: {
          trigger: container,
          start: 'top 88%',
          once: true,
        },
      });
    });

    /* E. Footer revealed smoothly from under the last torn paper */
    const footer = document.querySelector('.site-footer');
    const footerReveal = footer ? footer.querySelector('.footer-reveal') : null;
    const footerWordmark = footer ? footer.querySelector('.footer-wordmark') : null;

    if (footer && footerReveal) {
      gsap.fromTo(
        footerReveal,
        { yPercent: -16, opacity: 0.45 },
        {
          yPercent: 0,
          opacity: 1,
          ease: 'none',
          scrollTrigger: {
            trigger: footer,
            start: 'top bottom',
            end: () => '+=' + Math.max(180, Math.min(footer.offsetHeight, window.innerHeight * 0.78)),
            scrub: true,
            invalidateOnRefresh: true,
          },
        }
      );
    }

    if (footer && footerWordmark) {
      gsap.fromTo(
        footerWordmark,
        { yPercent: 24, scale: 0.96, opacity: 0.35 },
        {
          yPercent: 0,
          scale: 1,
          opacity: 1,
          ease: 'none',
          scrollTrigger: {
            trigger: footer,
            start: 'top 92%',
            end: 'bottom bottom',
            scrub: true,
            invalidateOnRefresh: true,
          },
        }
      );
    }

    /* F. Keep ScrollTrigger synced when lens.js resizes .lens or fonts settle */
    let refreshTimer = null;
    const scheduleRefresh = () => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        ScrollTrigger.refresh();
        updateNavbar();
      }, 90);
    };

    const lensSection = document.querySelector('.lens');
    let ro = null;
    if (lensSection && 'ResizeObserver' in window) {
      let lastH = lensSection.offsetHeight;
      ro = new ResizeObserver(() => {
        const h = lensSection.offsetHeight;
        if (Math.abs(h - lastH) > 2) {
          lastH = h;
          scheduleRefresh();
        }
      });
      ro.observe(lensSection);
    }

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(scheduleRefresh);
    }
    window.addEventListener('load', scheduleRefresh);

    return () => {
      doc.classList.remove('motion-ready');
      clearTimeout(refreshTimer);
      if (ro) ro.disconnect();
      window.removeEventListener('load', scheduleRefresh);
    };
  });
})();
