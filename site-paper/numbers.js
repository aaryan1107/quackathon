/* Architecture request-path animation, architecture ground crossfade, and subtle arrivals.
   Never hides content in CSS; shows everything complete without JS or with reduced motion. */
(() => {
  const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const svg = document.getElementById('arch-svg');

  /* ========================================================================
     1. ONE-SHOT STEP-BY-STEP REQUEST PATH TRACE IN #architecture
     ======================================================================== */

  if (svg && !reducedQuery.matches && 'IntersectionObserver' in window) {
    const steps = [...svg.querySelectorAll('[data-arch-step]')].sort(
      (a, b) => Number(a.dataset.archStep) - Number(b.dataset.archStep)
    );
    const paths = [...svg.querySelectorAll('[data-arch-path]')];

    if (steps.length) {
      let played = false;
      let timers = [];

      function clearTrace() {
        timers.forEach((id) => clearTimeout(id));
        timers = [];
        svg.classList.remove('arch-ready');
        steps.forEach((el) => {
          el.classList.remove('is-lit', 'is-current');
        });
        paths.forEach((p) => {
          p.style.strokeDasharray = '';
          p.style.strokeDashoffset = '';
          p.style.opacity = '';
        });
      }

      // Prepare hidden offsets only once JS confirms motion is allowed.
      svg.classList.add('arch-ready');
      paths.forEach((p) => {
        const len = Math.ceil(p.getTotalLength ? p.getTotalLength() : 40);
        p.dataset.len = String(len);
        p.style.strokeDasharray = `${len} ${len}`;
        p.style.strokeDashoffset = String(len);
        p.style.opacity = '0.18';
      });

      function revealPaths(stageNum) {
        paths.forEach((p) => {
          if (Number(p.dataset.archPath) === stageNum) {
            p.style.opacity = '1';
            p.style.strokeDashoffset = '0';
          }
        });
      }

      function playOnce() {
        if (played) return;
        played = true;

        const stepDelay = 260;
        let lastEl = null;

        // Stage 0: entry arrows from caller -> MCP server -> Research engine
        revealPaths(0);

        steps.forEach((el, idx) => {
          const stageNum = Number(el.dataset.archStep);
          const id = setTimeout(() => {
            if (lastEl) lastEl.classList.remove('is-current');
            el.classList.add('is-lit', 'is-current');
            revealPaths(stageNum);
            lastEl = el;
          }, 180 + idx * stepDelay);
          timers.push(id);
        });

        // Final return arrow to "Back to the caller" and settle cleanly.
        const finishAt = 180 + steps.length * stepDelay + 140;
        timers.push(
          setTimeout(() => {
            if (lastEl) lastEl.classList.remove('is-current');
            revealPaths(99);
          }, finishAt)
        );
        timers.push(
          setTimeout(() => {
            clearTrace();
          }, finishAt + 520)
        );
      }

      const io = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            io.disconnect();
            playOnce();
          }
        },
        { threshold: 0.14, rootMargin: '0px 0px -8% 0px' }
      );
      io.observe(svg);

      reducedQuery.addEventListener('change', (e) => {
        if (e.matches) {
          io.disconnect();
          clearTrace();
        }
      });
    }
  }

  /* ========================================================================
     2. GSAP SCROLLTRIGGER: ARCHITECTURE GROUND & HEADING ARRIVALS
     ======================================================================== */

  if (!window.gsap || !window.ScrollTrigger) return;
  const { gsap, ScrollTrigger } = window;
  try {
    gsap.registerPlugin(ScrollTrigger);
  } catch {
    return;
  }

  const mm = gsap.matchMedia();
  mm.add('(prefers-reduced-motion: no-preference)', () => {
    const archGround = document.querySelector('.ground-arch');
    const archSection = document.getElementById('architecture');
    if (archGround && archSection) {
      gsap.fromTo(
        archGround,
        { opacity: 0 },
        {
          opacity: 1,
          ease: 'none',
          scrollTrigger: {
            trigger: archSection,
            start: 'top 86%',
            end: 'top 20%',
            scrub: 0.45,
          },
        }
      );
    }

    const headings = gsap.utils.toArray('#h-arch, #h-numbers, #h-nine');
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

    // Measuring-tape bars grow gently from the left axis once when scrolled in.
    gsap.utils.toArray('.bar-block').forEach((block) => {
      if (block.getBoundingClientRect().top < window.innerHeight * 0.85) return;
      const fills = block.querySelectorAll('.bar-fill:not(.is-zero)');
      if (!fills.length) return;
      gsap.from(fills, {
        scaleX: 0,
        duration: 0.58,
        stagger: 0.06,
        ease: 'power2.out',
        clearProps: 'transform',
        scrollTrigger: {
          trigger: block,
          start: 'top 88%',
          once: true,
        },
      });
    });
  });
})();
