(function() {
  const RealDate = Date;
  
  // Чтение даты из синхронного localStorage страницы
  let spoofedDateStr = window.localStorage.getItem('__mesh_spoofed_date');

  // Слушатель для обновления даты и безопасного ввода в React textarea из ISOLATED world
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.type === 'SET_MESH_DATE') {
      if (event.data.value) window.localStorage.setItem('__mesh_spoofed_date', event.data.value);
      else window.localStorage.removeItem('__mesh_spoofed_date');
      return;
    }
    if (event.data.type === 'SPEEDMESH_SET_TEXTAREA') {
      const ta = document.querySelector('textarea');
      if (!ta) return;
      ta.focus();
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(ta, event.data.value ?? '');
      else ta.value = event.data.value ?? '';
      const fk = Object.keys(ta).find(k => k.startsWith('__reactFiber'));
      if (fk && ta[fk]?.memoizedProps?.onChange) {
        ta[fk].memoizedProps.onChange({ target: ta, currentTarget: ta });
      }
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });

  if (!spoofedDateStr) return;

  const targetDate = new RealDate(spoofedDateStr + 'T10:00:00');
  if (Number.isNaN(targetDate.getTime())) return;
  const timeOffset = targetDate.getTime() - RealDate.now();

  function MockDate(...args) {
    if (!(this instanceof MockDate)) {
      return new RealDate(RealDate.now() + timeOffset).toString();
    }
    if (args.length === 0) {
      return new RealDate(RealDate.now() + timeOffset);
    }
    return new RealDate(...args);
  }

  MockDate.prototype = RealDate.prototype;
  MockDate.now = function() {
    return RealDate.now() + timeOffset;
  };
  MockDate.UTC = RealDate.UTC;
  MockDate.parse = RealDate.parse;

  window.Date = MockDate;
})();