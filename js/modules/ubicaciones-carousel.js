/* ═══════════════════════════════════════════════════════════
   LULIS — modules/ubicaciones-carousel.js
   Carrusel de ubicaciones con pestañas superiores, flechas y controles móviles táctiles.
   ═══════════════════════════════════════════════════════════ */

(function initUbicacionesCarousel() {
  const carousel = document.getElementById('ubicacionesCarousel');
  if (!carousel) return;

  const slides = Array.from(carousel.querySelectorAll('.ubi-slide'));
  const dots = Array.from(document.querySelectorAll('.ubi-dot, .ubi-tab'));
  const countEl = document.getElementById('ubiNavCount');
  if (slides.length === 0) return;

  let index = 0;
  let timer = null;

  function goTo(i) {
    index = (i + slides.length) % slides.length;
    slides.forEach((s, j) => s.classList.toggle('is-active', j === index));
    dots.forEach((d) => {
      const dIndex = parseInt(d.getAttribute('data-i'), 10);
      d.classList.toggle('is-active', dIndex === index);
    });
    if (countEl) {
      countEl.textContent = (index + 1) + ' / ' + slides.length;
    }
    carousel.dataset.index = String(index);
  }

  function start() {
    stop();
    timer = setInterval(() => goTo(index + 1), 9000);
  }

  function stop() {
    if (timer) clearInterval(timer);
  }

  /* Exponer globalmente para onclicks y llamadas móviles */
  window.goToUbicacion = function(i) {
    goTo(i);
    start();
  };
  window.nextUbicacion = function() {
    goTo(index + 1);
    start();
  };
  window.prevUbicacion = function() {
    goTo(index - 1);
    start();
  };

  /* Helper para enlazar click y touchend */
  function bindAction(el, fn) {
    if (!el) return;
    el.addEventListener('click', (e) => {
      e.preventDefault();
      fn(e);
    });
    el.addEventListener('touchend', (e) => {
      e.preventDefault();
      fn(e);
    }, { passive: false });
  }

  // Flechas existentes
  const prevArrows = Array.from(carousel.querySelectorAll('.ubi-arrow--prev, .ubi-nav-prev'));
  const nextArrows = Array.from(carousel.querySelectorAll('.ubi-arrow--next, .ubi-nav-next'));
  prevArrows.forEach(btn => bindAction(btn, () => window.prevUbicacion()));
  nextArrows.forEach(btn => bindAction(btn, () => window.nextUbicacion()));

  // Pestañas y Dots
  dots.forEach(d => {
    const dIndex = parseInt(d.getAttribute('data-i'), 10);
    bindAction(d, () => window.goToUbicacion(dIndex));
  });

  // Pausar en hover (desktop)
  carousel.addEventListener('mouseenter', stop);
  carousel.addEventListener('mouseleave', start);

  // Iniciar autoplay cuando la sección es visible
  if ('IntersectionObserver' in window) {
    const obs = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && entry.intersectionRatio > 0.3) start();
      else stop();
    }, { threshold: [0, 0.3, 0.7] });
    obs.observe(carousel);
  } else {
    start();
  }

  // Inicializar contador
  if (countEl) countEl.textContent = '1 / ' + slides.length;
})();
