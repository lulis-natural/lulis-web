/* ═══════════════════════════════════════════════════════════
   LULIS — modules/navbar.js
   Maneja el scroll del navbar y el menú móvil con navegación fluida.
   ═══════════════════════════════════════════════════════════ */

(function initNavbar() {
  const navbar     = document.getElementById('navbar');
  const mobileMenu = document.getElementById('mobileMenu');
  const hamburger  = document.getElementById('hamburgerBtn') || document.querySelector('.hamburger');
  const closeBtn   = document.getElementById('menuCloseBtn') || document.querySelector('.mobile-close');

  if (!navbar || !mobileMenu || !hamburger) return;

  /* ── Scroll: añade clase .scrolled al navbar ── */
  window.addEventListener('scroll', () => {
    navbar.classList.toggle('scrolled', window.scrollY > 60);
  }, { passive: true });

  /* ── Toggle del menú móvil ── */
  function toggleMenu(forceOpen) {
    const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : !mobileMenu.classList.contains('open');
    mobileMenu.classList.toggle('open', shouldOpen);
    document.body.classList.toggle('menu-open', shouldOpen);
    document.body.style.overflow = shouldOpen ? 'hidden' : '';
    hamburger.setAttribute('aria-expanded', String(shouldOpen));
    mobileMenu.setAttribute('aria-hidden', String(!shouldOpen));
  }

  window.toggleMenu = toggleMenu;

  hamburger.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    toggleMenu();
  });

  if (closeBtn) {
    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleMenu(false);
    });
  }

  /* Cerrar y navegar suavemente al clickear un link del menu */
  mobileMenu.querySelectorAll('a').forEach(a => {
    const handleMenuClick = (e) => {
      const href = a.getAttribute('href');
      toggleMenu(false);

      if (href && href.startsWith('#')) {
        e.preventDefault();
        const targetId = href.substring(1);
        const targetEl = document.getElementById(targetId) || document.querySelector(href);
        if (targetEl) {
          setTimeout(() => {
            const navH = (navbar && navbar.offsetHeight) || 70;
            const top = targetEl.getBoundingClientRect().top + window.pageYOffset - navH;
            window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
          }, 120);
        }
      }
    };

    a.addEventListener('click', handleMenuClick);
    a.addEventListener('touchend', (e) => {
      // Si fue un tap limpio
      handleMenuClick(e);
    }, { passive: false });
  });

  /* Cerrar al hacer click fuera del menu */
  document.addEventListener('click', (e) => {
    if (mobileMenu.classList.contains('open')
        && !mobileMenu.contains(e.target)
        && !hamburger.contains(e.target)) {
      toggleMenu(false);
    }
  });

  /* Cerrar con tecla Escape */
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mobileMenu.classList.contains('open')) {
      toggleMenu(false);
    }
  });
})();
