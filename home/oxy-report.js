(() => {
  if (window.name === 'homeErrScan') return;

  const wrong = '.wrong,.bad,.no';
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const stops = typeof STOPS !== 'undefined' ? STOPS : [];
  const exerciseSlides = [...document.querySelectorAll('.slide[data-key]')].slice(1, -1);
  const mistakeLog = new Set();
  const storageKey = 'oxy-mistakes:' + location.pathname;
  const isTest = document.body.hasAttribute('data-oxy-test');

  function title(slide) {
    return clean(slide.querySelector('h2,h3')?.textContent) || slide.dataset.key;
  }

  if (!isTest) {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
      if (Array.isArray(saved)) saved.filter(value => typeof value === 'string').slice(0, 40)
        .forEach(value => mistakeLog.add(value));
    } catch {}
  }

  function record(element) {
    if (!element.matches(wrong) || element.closest('nav,.dots,.bank,.wchips,[hidden]')) return;
    const slide = element.closest('.slide[data-key]');
    const scene = element.closest('#sBody');
    if (!scene && !exerciseSlides.includes(slide)) return;
    const choice = clean(element.value || element.querySelector('.en')?.textContent ||
      element.textContent || element.getAttribute('aria-label') ||
      element.getAttribute('data-id') || element.getAttribute('data-w'));
    if (!choice || choice === '?') return;
    const row = element.closest('.tk-row,.qrow,.tk-sent');
    const question = clean(row?.textContent || element.parentElement?.previousElementSibling?.textContent)
      .slice(0, 65);
    const line = (scene ? clean(document.querySelector('#sTitle')?.textContent) : title(slide)).slice(0, 65) + ': ✗ «' + choice.slice(0, 55) + '»' +
      (question && question !== choice ? ' · ' + question : '');
    if (mistakeLog.has(line) || mistakeLog.size >= 40) return;
    mistakeLog.add(line);
    try { localStorage.setItem(storageKey, JSON.stringify([...mistakeLog])); } catch {}
  }

  if (!isTest) {
    const observer = new MutationObserver(records => {
      for (const change of records) {
        if (change.type === 'attributes') record(change.target);
        for (const element of change.addedNodes) {
          if (!(element instanceof Element)) continue;
          record(element);
          element.querySelectorAll(wrong).forEach(record);
        }
      }
    });
    observer.observe(document.body, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['class']
    });
  }

  function makeDetails(params) {
    const existing = params.get('e');
    const errors = existing && existing !== '-' ? existing.split('\n') : [...mistakeLog];
    const markers = params.get('d') || '';
    const unfinished = stops.length ? stops.filter((_, index) => markers[index] === '0').map(stop => stop.t).join(', ') : exerciseSlides.filter((_, index) => markers[index] === '0')
      .map(title).join(', ');
    const weakSections = isTest ? exerciseSlides.flatMap(slide => {
      const match = /^t(\d+)$/.exec(slide.dataset.key);
      const points = match && /^([0-9]+)\s*\/\s*([0-9]+)$/.exec(
        clean(slide.querySelector('#s' + match[1])?.textContent)
      );
      return points && Number(points[1]) < Number(points[2])
        ? [title(slide) + ' — ' + points[1] + '/' + points[2]] : [];
    }) : [];
    const prefix = isTest ? weakSections.map(section => 'Раздел · ' + section).join('\n').slice(0, 360) : [
      'Выполнено шагов: ' + params.get('s') + ' из ' + params.get('m') + '.',
      unfinished ? 'Остались: ' + unfinished.slice(0, 200) + '.' : '',
      errors.length ? 'Ошибки, отмеченные при проверке:' : ''
    ].filter(Boolean).join('\n');
    return [prefix, ...errors].filter(Boolean).join('\n').slice(0, 1450);
  }

  const originalFetch = window.fetch;
  window.fetch = function (resource, options) {
    if (typeof resource !== 'string' || !resource.includes('a=home-done&')) {
      return originalFetch.call(this, resource, options);
    }
    const url = new URL(resource, location.href);
    const details = makeDetails(url.searchParams);
    if (details) url.searchParams.set('e', details);
    return originalFetch.call(this, url.href, options);
  };
})();
