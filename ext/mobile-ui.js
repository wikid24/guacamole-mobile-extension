(function () {
  'use strict';

  // Mobile/touch-primary detection: overlay UI loads everywhere (including fullscreen desktop),
  // while mobile-only viewport/InputSink/menu overrides apply only when IS_MOBILE is true.
  const IS_MOBILE = (
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(navigator.userAgent || '')
  );

  const KEYSYMS = {
    ESC: 0xFF1B, TAB: 0xFF09, CTRL: 0xFFE3, ALT: 0xFFE9, SHIFT: 0xFFE1, WIN: 0xFFE7,
    UP: 0xFF52, DOWN: 0xFF54, LEFT: 0xFF51, RIGHT: 0xFF53,
    HOME: 0xFF50, END: 0xFF57, PGUP: 0xFF55, PGDN: 0xFF56,
    INS: 0xFF63, DEL: 0xFFFF, BS: 0xFF08, ENTER: 0xFF0D,
    F1: 0xFFBE, F2: 0xFFBF, F3: 0xFFC0, F4: 0xFFC1, F5: 0xFFC2, F6: 0xFFC3,
    F7: 0xFFC4, F8: 0xFFC5, F9: 0xFFC6, F10: 0xFFC7, F11: 0xFFC8, F12: 0xFFC9
  };

  const MODIFIER_KEYSYMS = new Set([
    KEYSYMS.CTRL, 0xFFE4,
    KEYSYMS.ALT, 0xFFEA,
    KEYSYMS.SHIFT, 0xFFE2,
    KEYSYMS.WIN, 0xFFE8
  ]);

  const MODIFIERS = [
    { id: 'CTRL', label: 'Ctrl' },
    { id: 'ALT', label: 'Alt' },
    { id: 'SHIFT', label: 'Shift' },
    { id: 'WIN', label: '\u229E Win' }
  ];

  const NAV_KEYS = [
    ['\u25C0', KEYSYMS.LEFT, 'Left arrow'],
    ['\u25B2', KEYSYMS.UP, 'Up arrow'],
    ['\u25BC', KEYSYMS.DOWN, 'Down arrow'],
    ['\u25B6', KEYSYMS.RIGHT, 'Right arrow'],
    ['\u232B', KEYSYMS.BS, 'Backspace', true],
    ['Del', KEYSYMS.DEL, 'Delete'],
    ['Home', KEYSYMS.HOME, 'Home'],
    ['End', KEYSYMS.END, 'End'],
    ['PgUp', KEYSYMS.PGUP, 'Page Up'],
    ['PgDn', KEYSYMS.PGDN, 'Page Down'],
    ['Ins', KEYSYMS.INS, 'Insert']
  ];

  const FN_KEYS = Array.from({ length: 12 }, (_, i) => {
    const label = 'F' + (i + 1);
    return [label, KEYSYMS[label], label];
  });

  const PAD = '_';
  const ZWSP = 0x200B;
  const DRAG_THRESHOLD_PX = 4;
  const SWIPE_THRESHOLD_PX = 14;
  const stickyState = { CTRL: false, ALT: false, SHIFT: false, WIN: false };

  let cachedManagedClient = null;
  let cachedClient = null;
  let cachedRemoteClipboard = '';
  let angularHooked = false;
  let barVisible = false;
  let fnMode = false;
  let compactMode = false;
  let rawImeEl = null;
  let wakeLock = null;

  const typeQueue = [];
  let typeDraining = false;

  // Apply mobile-only viewport & layout lock (never modifies desktop viewports).
  function configureMobileViewport() {
    if (!IS_MOBILE) return;
    document.documentElement.classList.add('gmui-mobile');

    let meta = document.querySelector('meta[name="viewport"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'viewport';
      meta.content = 'width=device-width, initial-scale=1.0, interactive-widget=resizes-visual';
      if (document.head) document.head.appendChild(meta);
    } else if (!/interactive-widget=/i.test(meta.content || '')) {
      meta.content = (meta.content ? meta.content + ', ' : '') + 'interactive-widget=resizes-visual';
    }
  }

  // Patch Guacamole.InputSink on mobile so its deferred focus()->click()->select() never fires
  // upon connecting to a client (which triggers Android Chrome's floating "Paste" popup).
  function patchGuacamoleInputSink() {
    if (!window.Guacamole || !window.Guacamole.InputSink || window.Guacamole.InputSink._gmuiPatched) return;
    const OrigInputSink = window.Guacamole.InputSink;
    function MobileSafeInputSink() {
      const inst = new OrigInputSink();
      const field = typeof inst.getElement === 'function' ? inst.getElement() : null;
      if (field) {
        field.disabled = true;
        field.readOnly = true;
        field.tabIndex = -1;
        field.style.left = '-9999px';
        field.style.pointerEvents = 'none';
      }
      inst.focus = function () {};
      return inst;
    }
    MobileSafeInputSink.prototype = OrigInputSink.prototype;
    MobileSafeInputSink._gmuiPatched = true;
    window.Guacamole.InputSink = MobileSafeInputSink;
  }

  // Detect Guacamole's hidden InputSink and clipboardService fallback target (.clipboard-service-target).
  function isGuacHiddenSink(el) {
    if (!el || el.id === 'gmui-raw-ime' || el.id === 'gmui-clip-text') return false;
    if (el.tagName !== 'TEXTAREA' && el.tagName !== 'INPUT') return false;
    if (el.classList.contains('clipboard-service-target') || el.classList.contains('input-sink')) return true;
    if (el.closest('#gmui-root, .menu, .clipboard, .login-ui, .text-input')) return false;
    const style = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return (
      parseFloat(style.opacity) === 0 ||
      (rect.width <= 4 && rect.height <= 4) ||
      style.color === 'rgba(0, 0, 0, 0)'
    );
  }

  function neutralizeSinkElement(el) {
    if (!el._gmuiNeutralized) {
      el._gmuiNeutralized = true;
      el.disabled = true;
      el.readOnly = true;
      el.tabIndex = -1;
      el.style.left = '-9999px';
      el.style.top = '40%';
      el.style.pointerEvents = 'none';
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); });
    }
    if (document.activeElement === el) {
      el.blur();
    }
  }

  function neutralizeGuacInputSinks() {
    if (!IS_MOBILE) return;
    patchGuacamoleInputSink();
    const candidates = document.querySelectorAll('textarea, input');
    for (let i = 0; i < candidates.length; i++) {
      if (isGuacHiddenSink(candidates[i])) {
        neutralizeSinkElement(candidates[i]);
      }
    }
  }

  // Mobile-only: capture-phase `focus` runs BEFORE Guacamole.InputSink's and clipboardService's
  // listeners, preventing deferred field.click() + selectAll() from triggering Android's "Paste" popup.
  if (IS_MOBILE) {
    patchGuacamoleInputSink();
    document.addEventListener('focus', (e) => {
      if (isGuacHiddenSink(e.target)) {
        e.stopPropagation();
        neutralizeSinkElement(e.target);
      }
    }, true);
  }

  function setWakeLock(active) {
    if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
    if (active && !wakeLock && !document.hidden) {
      navigator.wakeLock.request('screen').then((lock) => {
        wakeLock = lock;
        lock.addEventListener('release', () => { wakeLock = null; });
      }).catch(() => {});
    } else if (!active && wakeLock) {
      const prev = wakeLock;
      wakeLock = null;
      prev.release().catch(() => {});
    }
  }

  function disableAutocorrect(el) {
    if (!el) return;
    el.setAttribute('autocomplete', 'off');
    el.setAttribute('autocorrect', 'off');
    el.setAttribute('autocapitalize', 'none');
    el.setAttribute('spellcheck', 'false');
    el.setAttribute('enterkeyhint', 'enter');
    el.setAttribute('data-gramm', 'false');
    el.setAttribute('data-enable-grammarly', 'false');
    try { el.spellcheck = false; } catch (_) {}
  }

  function safeApply(scope, fn) {
    if (!scope) return;
    try {
      if (scope.$$phase || (scope.$root && scope.$root.$$phase)) {
        fn();
      } else {
        scope.$apply(fn);
      }
    } catch (_) {}
  }

  function hasActiveSticky() {
    return stickyState.CTRL || stickyState.ALT || stickyState.SHIFT || stickyState.WIN;
  }

  function getKeyboardHeight() {
    const vv = window.visualViewport;
    if (vv) {
      return Math.max(0, Math.round(window.innerHeight - (vv.height + vv.offsetTop)));
    }
    return 0;
  }

  function getViewportBounds() {
    const kbHeight = getKeyboardHeight();
    const vv = window.visualViewport;
    if (vv) {
      const visibleHeight = Math.min(vv.height, Math.max(160, window.innerHeight - kbHeight));
      return { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: visibleHeight };
    }
    return { left: 0, top: 0, width: window.innerWidth, height: Math.max(160, window.innerHeight - kbHeight) };
  }

  function makeDraggable(targetEl, handleEl, storageKey) {
    let pointerId = null;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;
    let reclampQueued = false;

    function clampAndApply(left, top) {
      const rect = targetEl.getBoundingClientRect();
      const vp = getViewportBounds();
      const pad = 4;
      const minLeft = vp.left + pad;
      const minTop = vp.top + pad;
      const maxLeft = Math.max(minLeft, vp.left + vp.width - rect.width - pad);
      const maxTop = Math.max(minTop, vp.top + vp.height - rect.height - pad);
      const clampedLeft = Math.min(Math.max(minLeft, left), maxLeft);
      const clampedTop = Math.min(Math.max(minTop, top), maxTop);

      targetEl.style.left = clampedLeft + 'px';
      targetEl.style.top = clampedTop + 'px';
      targetEl.style.right = 'auto';
      targetEl.style.bottom = 'auto';
      targetEl.style.transform = 'none';
      return { left: clampedLeft, top: clampedTop };
    }

    if (storageKey) {
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
        if (saved && typeof saved.left === 'number' && typeof saved.top === 'number') {
          requestAnimationFrame(() => clampAndApply(saved.left, saved.top));
        }
      } catch (_) {}
    }

    handleEl.addEventListener('pointerdown', (e) => {
      if (e.target && e.target.closest('button') && e.target !== handleEl) return;
      pointerId = e.pointerId;
      moved = false;
      const rect = targetEl.getBoundingClientRect();
      origLeft = rect.left;
      origTop = rect.top;
      startX = e.clientX;
      startY = e.clientY;
      if (handleEl.setPointerCapture) {
        try { handleEl.setPointerCapture(pointerId); } catch (_) {}
      }
      e.preventDefault();
    });

    handleEl.addEventListener('pointermove', (e) => {
      if (pointerId !== e.pointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      moved = true;
      clampAndApply(origLeft + dx, origTop + dy);
      e.preventDefault();
    });

    function endDrag(e) {
      if (pointerId !== e.pointerId) return;
      if (handleEl.releasePointerCapture) {
        try { handleEl.releasePointerCapture(pointerId); } catch (_) {}
      }
      pointerId = null;
      if (moved && storageKey) {
        const pos = clampAndApply(origLeft + (e.clientX - startX), origTop + (e.clientY - startY));
        try { localStorage.setItem(storageKey, JSON.stringify(pos)); } catch (_) {}
      }
      moved = false;
    }

    handleEl.addEventListener('pointerup', endDrag);
    handleEl.addEventListener('pointercancel', endDrag);

    function scheduleReclamp() {
      if (reclampQueued || targetEl.style.transform !== 'none') return;
      reclampQueued = true;
      requestAnimationFrame(() => {
        reclampQueued = false;
        if (targetEl.style.transform === 'none') {
          const rect = targetEl.getBoundingClientRect();
          clampAndApply(rect.left, rect.top);
        }
      });
    }

    window.addEventListener('resize', scheduleReclamp);
    window.addEventListener('orientationchange', () => setTimeout(scheduleReclamp, 150));
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', scheduleReclamp);
    }
  }

  function getInjector() {
    try { return window.angular ? window.angular.element(document.body).injector() : null; }
    catch (_) { return null; }
  }

  function getClientMenuScope() {
    try {
      const view = document.querySelector('.client-view') || document.querySelector('.menu');
      if (view && window.angular) {
        let scope = window.angular.element(view).scope();
        while (scope) {
          if (scope.menu && typeof scope.menu.shown === 'boolean') return scope;
          scope = scope.$parent;
        }
      }
    } catch (_) {}
    return null;
  }

  function isClientConnected(mc) {
    return !!(mc && mc.client && mc.clientState && mc.clientState.connectionState === 'CONNECTED');
  }

  // Prefer the currently focused client (supports Guacamole 1.6+ tiled/multi-connection views
  // as well as 1.4/1.5 single-connection views).
  function getActiveManagedClient() {
    const scope = getClientMenuScope();
    if (scope && isClientConnected(scope.focusedClient)) {
      return scope.focusedClient;
    }

    const injector = getInjector();
    if (!injector) return null;
    try {
      const clients = injector.get('guacClientManager').getManagedClients() || {};
      const values = Object.values(clients);
      if (!values.length) return null;
      return (
        values.find((mc) => isClientConnected(mc) && mc.clientProperties && mc.clientProperties.focused) ||
        values.find(isClientConnected) ||
        null
      );
    } catch (_) {
      return null;
    }
  }

  function resolveClient() {
    const mc = getActiveManagedClient();
    cachedManagedClient = mc;
    cachedClient = mc ? mc.client : null;
    if (cachedClient) ensureClientKeyHook(cachedClient);
    return cachedClient;
  }

  function getClientFast() {
    if (cachedManagedClient && isClientConnected(cachedManagedClient)) {
      return cachedClient;
    }
    return resolveClient();
  }

  function isGuacMenuOpen() {
    const scope = getClientMenuScope();
    return !!(scope && scope.menu && scope.menu.shown);
  }

  function isBlockingModalVisible() {
    const loginEl = document.querySelector('.login-ui');
    if (loginEl) {
      const s = window.getComputedStyle(loginEl);
      if (s.display !== 'none' && s.visibility !== 'hidden' && !loginEl.classList.contains('ng-hide')) {
        return true;
      }
    }
    const modal = document.querySelector('.global-status-modal, .logged-out-modal, .fatal-page-error-modal');
    if (modal) {
      const s = window.getComputedStyle(modal);
      if (s.display !== 'none' && s.visibility !== 'hidden') return true;
    }
    return false;
  }

  function getVisibleNativeTextInput() {
    const scope = getClientMenuScope();
    if (scope) {
      if (scope.showTextInput === false) return null;
      if (scope.menu && typeof scope.menu.inputMethod === 'string' && scope.menu.inputMethod !== 'text') {
        return null;
      }
    }
    const ti = document.querySelector('.text-input-container .text-input, .text-input');
    if (!ti || ti.classList.contains('ng-hide')) return null;
    const style = window.getComputedStyle(ti);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) < 0.05) {
      return null;
    }
    const rect = ti.getBoundingClientRect();
    if (rect.height <= 0 || rect.width <= 0 || rect.top >= window.innerHeight - 2 || rect.bottom <= 2) {
      return null;
    }
    return { el: ti, height: Math.ceil(rect.height) };
  }

  function extractTextFromClipboardData(payload) {
    if (!payload) return Promise.resolve('');
    const raw = (typeof payload === 'object' && 'data' in payload && !(payload instanceof Blob))
      ? payload.data
      : payload;
    if (!raw) return Promise.resolve('');
    if (typeof raw === 'string') return Promise.resolve(raw);
    if (raw instanceof Blob) {
      if (typeof raw.text === 'function') {
        return raw.text().catch(() => '');
      }
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result || '');
        reader.onerror = () => resolve('');
        reader.readAsText(raw);
      });
    }
    return Promise.resolve(String(raw));
  }

  function readRemoteClipboard() {
    const attempts = [];
    const mc = getActiveManagedClient();
    if (mc && mc.clipboardData) attempts.push(extractTextFromClipboardData(mc.clipboardData));

    try {
      const nativeEl = document.querySelector('guac-clipboard, .clipboard');
      if (nativeEl && window.angular) {
        const sc = window.angular.element(nativeEl).isolateScope() || window.angular.element(nativeEl).scope();
        if (sc && sc.data) attempts.push(extractTextFromClipboardData(sc.data));
        const nativeTa = nativeEl.querySelector('textarea');
        if (nativeTa && nativeTa.value) attempts.push(Promise.resolve(nativeTa.value));
      }
    } catch (_) {}

    if (cachedRemoteClipboard) attempts.push(Promise.resolve(cachedRemoteClipboard));

    return Promise.all(attempts).then((results) => {
      const found = results.find((txt) => txt && txt.length > 0) || '';
      if (found) cachedRemoteClipboard = found;
      return found;
    });
  }

  function ensureClientKeyHook(client) {
    if (!client || client._gmuiWrapped) return;
    const origSendKey = client.sendKeyEvent.bind(client);
    client._gmuiWrapped = true;

    client.sendKeyEvent = function (pressed, keysym) {
      const isMod = MODIFIER_KEYSYMS.has(keysym);
      const sticky = hasActiveSticky();

      if (!isMod && sticky) {
        if (stickyState.SHIFT && keysym >= 0x0061 && keysym <= 0x007A) {
          keysym -= 0x20;
        } else if (!stickyState.SHIFT && (stickyState.CTRL || stickyState.ALT || stickyState.WIN) &&
          keysym >= 0x0041 && keysym <= 0x005A) {
          keysym += 0x20;
        }
      }

      if (pressed && !isMod && sticky) {
        Object.keys(stickyState).forEach((name) => {
          if (stickyState[name]) origSendKey(1, KEYSYMS[name]);
        });
      }

      const res = origSendKey(pressed, keysym);

      if (!pressed && !isMod && sticky) {
        releaseAllSticky();
      }
      return res;
    };
  }

  function syncStickyButtonUI(name) {
    const active = !!stickyState[name];
    document.querySelectorAll('#gmui-bar [data-mod="' + name + '"]').forEach((el) => {
      el.classList.toggle('gmui-active', active);
      el.setAttribute('aria-pressed', String(active));
    });
  }

  function setSticky(name, active) {
    const client = getClientFast();
    if (stickyState[name] === active) return;
    stickyState[name] = active;
    syncStickyButtonUI(name);
    if (client) {
      try { client.sendKeyEvent(active ? 1 : 0, KEYSYMS[name]); } catch (_) {}
    }
  }

  function releaseAllSticky() {
    Object.keys(stickyState).forEach((name) => {
      if (stickyState[name]) setSticky(name, false);
    });
  }

  function clearTypeQueue() {
    typeQueue.length = 0;
    typeDraining = false;
  }

  function tapKey(keysym) {
    if (isGuacMenuOpen()) return;
    const client = getClientFast();
    if (!client) return;
    try {
      client.sendKeyEvent(1, keysym);
      client.sendKeyEvent(0, keysym);
    } catch (_) {
      cachedClient = null;
      cachedManagedClient = null;
    }
  }

  // Matches Apache Guacamole's official keysymFromCodepoint() in guacTextInput.js.
  function charToKeysym(ch) {
    if (ch === '\n' || ch === '\r') return KEYSYMS.ENTER;
    if (ch === '\t') return KEYSYMS.TAB;
    const code = ch.codePointAt(0);
    if (code === undefined || code === ZWSP) return null;
    if (code <= 0x1F || (code >= 0x7F && code <= 0x9F)) return 0xFF00 | code;
    if (code <= 0x00FF) return code;
    if (code <= 0x10FFFF) return 0x01000000 | code;
    return null;
  }

  function drainTypeQueue() {
    const client = getClientFast();
    if (!client || !typeQueue.length || isGuacMenuOpen()) {
      clearTypeQueue();
      return;
    }
    const batch = Math.min(16, typeQueue.length);
    try {
      for (let i = 0; i < batch; i++) {
        const ks = typeQueue.shift();
        client.sendKeyEvent(1, ks);
        client.sendKeyEvent(0, ks);
      }
    } catch (_) {
      clearTypeQueue();
      cachedClient = null;
      cachedManagedClient = null;
      return;
    }
    if (typeQueue.length) {
      requestAnimationFrame(drainTypeQueue);
    } else {
      typeDraining = false;
    }
  }

  function typeTextKeys(text) {
    if (isGuacMenuOpen()) return;
    const client = getClientFast();
    if (!client || !text) return;
    const normalized = text.replace(/\r\n?/g, '\n');

    if (!typeDraining && normalized.length <= 16) {
      try {
        for (const ch of normalized) {
          const ks = charToKeysym(ch);
          if (ks !== null) {
            client.sendKeyEvent(1, ks);
            client.sendKeyEvent(0, ks);
          }
        }
      } catch (_) {
        cachedClient = null;
        cachedManagedClient = null;
      }
      return;
    }

    for (const ch of normalized) {
      const ks = charToKeysym(ch);
      if (ks !== null) typeQueue.push(ks);
    }
    if (typeQueue.length && !typeDraining) {
      typeDraining = true;
      drainTypeQueue();
    }
  }

  function sendRemoteClipboard(text) {
    const mc = getActiveManagedClient();
    const client = mc ? mc.client : getClientFast();
    if (!client) return false;

    // Prefer Guacamole's official ManagedClient.setClipboard when available so Guacamole's
    // internal clipboard state stays in sync; fall back to createClipboardStream directly.
    try {
      const injector = getInjector();
      if (mc && injector && injector.has('ManagedClient') && injector.has('ClipboardData')) {
        const ManagedClient = injector.get('ManagedClient');
        const ClipboardData = injector.get('ClipboardData');
        if (ManagedClient && typeof ManagedClient.setClipboard === 'function') {
          ManagedClient.setClipboard(mc, new ClipboardData({ type: 'text/plain', data: text }));
          cachedRemoteClipboard = text;
          return true;
        }
      }
    } catch (_) {}

    try {
      const stream = client.createClipboardStream('text/plain');
      const writer = new window.Guacamole.StringWriter(stream);
      writer.sendText(text);
      writer.sendEnd();
      cachedRemoteClipboard = text;
      return true;
    } catch (_) {
      return false;
    }
  }

  function bindSwipeSafeTap(el, onTap) {
    let startX = 0;
    let startY = 0;
    let moved = false;
    let lastTouchFire = 0;

    el.addEventListener('mousedown', (e) => { e.preventDefault(); });
    el.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches.length) {
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        moved = false;
      }
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (e.touches && e.touches.length) {
        if (Math.abs(e.touches[0].clientX - startX) > SWIPE_THRESHOLD_PX ||
            Math.abs(e.touches[0].clientY - startY) > SWIPE_THRESHOLD_PX) {
          moved = true;
        }
      }
    }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (!moved) {
        e.preventDefault();
        lastTouchFire = Date.now();
        onTap();
      }
    }, { passive: false });
    el.addEventListener('click', () => {
      if (Date.now() - lastTouchFire < 400) return;
      onTap();
    });
  }

  function bindRepeatableTap(el, onFire) {
    let startX = 0;
    let startY = 0;
    let moved = false;
    let holdTimer = null;
    let repeatTimer = null;
    let didRepeat = false;
    let activeTouch = false;
    let lastTouchFire = 0;

    function stopRepeat() {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      if (repeatTimer) { clearInterval(repeatTimer); repeatTimer = null; }
    }

    function startHold() {
      stopRepeat();
      didRepeat = false;
      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (moved) return;
        didRepeat = true;
        onFire();
        repeatTimer = setInterval(() => {
          if (moved) { stopRepeat(); return; }
          onFire();
        }, 55);
      }, 350);
    }

    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (Date.now() - lastTouchFire < 400) return;
      moved = false;
      startHold();
    });
    el.addEventListener('mouseup', stopRepeat);
    el.addEventListener('mouseleave', stopRepeat);

    el.addEventListener('touchstart', (e) => {
      activeTouch = true;
      moved = false;
      if (e.touches && e.touches.length) {
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
      }
      startHold();
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (e.touches && e.touches.length) {
        if (Math.abs(e.touches[0].clientX - startX) > SWIPE_THRESHOLD_PX ||
            Math.abs(e.touches[0].clientY - startY) > SWIPE_THRESHOLD_PX) {
          moved = true;
          stopRepeat();
        }
      }
    }, { passive: true });
    el.addEventListener('touchend', (e) => {
      stopRepeat();
      if (!moved && !didRepeat) {
        e.preventDefault();
        lastTouchFire = Date.now();
        onFire();
      } else if (didRepeat) {
        e.preventDefault();
        lastTouchFire = Date.now();
      }
      activeTouch = false;
    }, { passive: false });
    el.addEventListener('touchcancel', () => { stopRepeat(); activeTouch = false; });

    el.addEventListener('click', () => {
      if (activeTouch || didRepeat || Date.now() - lastTouchFire < 400) return;
      onFire();
    });
  }

  function isolateRootEvents(root) {
    const events = [
      'keydown', 'keyup', 'keypress', 'input', 'beforeinput',
      'compositionstart', 'compositionupdate', 'compositionend',
      'mousedown', 'mouseup', 'click', 'touchstart', 'touchend', 'pointerdown', 'pointerup',
      'copy', 'cut', 'paste'
    ];
    events.forEach((evName) => {
      root.addEventListener(evName, (e) => { e.stopPropagation(); }, false);
    });
  }

  function buildUI() {
    if (document.getElementById('gmui-root')) return;
    configureMobileViewport();

    const root = document.createElement('div');
    root.id = 'gmui-root';
    root.style.display = 'none';
    isolateRootEvents(root);

    rawImeEl = document.createElement('textarea');
    rawImeEl.id = 'gmui-raw-ime';
    rawImeEl.rows = 1;
    rawImeEl.cols = 1;
    rawImeEl.value = PAD;
    rawImeEl.tabIndex = -1;
    rawImeEl.setAttribute('aria-hidden', 'true');
    rawImeEl.setAttribute('inputmode', 'text');
    disableAutocorrect(rawImeEl);

    function resetPad(ensureEnd) {
      if (rawImeEl.value !== PAD) {
        rawImeEl.value = PAD;
      } else if (ensureEnd && rawImeEl.selectionStart !== PAD.length) {
        rawImeEl.value = '';
        rawImeEl.value = PAD;
      }
    }

    rawImeEl.addEventListener('contextmenu', (e) => { e.preventDefault(); });

    rawImeEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        tapKey(KEYSYMS.ENTER);
        resetPad(false);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        tapKey(KEYSYMS.BS);
        resetPad(false);
      }
    });

    rawImeEl.addEventListener('input', (e) => {
      const val = rawImeEl.value;
      if (e.inputType === 'deleteContentBackward' || val.length === 0) {
        tapKey(KEYSYMS.BS);
      } else if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') {
        tapKey(KEYSYMS.ENTER);
      } else {
        const added = val.startsWith(PAD) ? val.slice(PAD.length) : val;
        if (added) typeTextKeys(added);
      }
      resetPad(false);
    });

    const topBar = document.createElement('div');
    topBar.id = 'gmui-top-bar';
    topBar.setAttribute('role', 'toolbar');
    topBar.setAttribute('aria-label', 'Guac Mobile UI Controls');

    const dragHandle = document.createElement('div');
    dragHandle.id = 'gmui-top-drag';
    dragHandle.title = 'Drag to reposition';
    dragHandle.setAttribute('aria-label', 'Drag toolbar');
    dragHandle.textContent = '\u22EE\u22EE';

    function makePill(label, opts, onTap) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'gmui-pill';
      b.textContent = label;
      if (opts.title) b.title = opts.title;
      if (opts.ariaLabel) b.setAttribute('aria-label', opts.ariaLabel);
      if (opts.toggle) b.setAttribute('aria-pressed', 'false');
      if (opts.repeatable) bindRepeatableTap(b, onTap);
      else if (opts.keepFocus) bindSwipeSafeTap(b, onTap);
      else b.addEventListener('click', onTap);
      return b;
    }

    const bar = document.createElement('div');
    bar.id = 'gmui-bar';
    bar.className = 'gmui-hidden';

    const drawer = document.createElement('div');
    drawer.id = 'gmui-clip-drawer';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-label', 'Clipboard and Text Input');

    function setTypePillActive(active) {
      typePill.classList.toggle('gmui-active', active);
      typePill.setAttribute('aria-pressed', String(active));
    }

    function setMenuPillActive(active) {
      menuPill.classList.toggle('gmui-active', active);
      menuPill.setAttribute('aria-pressed', String(active));
    }

    let everSawKeyboardHeight = false;
    let lastKbHeight = 0;
    let layoutQueued = false;

    function syncLayout() {
      if (layoutQueued) return;
      layoutQueued = true;
      requestAnimationFrame(() => {
        layoutQueued = false;
        const kbHeight = getKeyboardHeight();
        if (kbHeight > 40) everSawKeyboardHeight = true;

        if (kbHeight === 0 && lastKbHeight > 40) {
          setTypePillActive(false);
        } else if (document.activeElement === rawImeEl && kbHeight > 40) {
          setTypePillActive(true);
        }
        lastKbHeight = kbHeight;

        const nativeTi = getVisibleNativeTextInput();
        const nativeOpen = !!nativeTi;
        if (nativeOpen !== compactMode) {
          compactMode = nativeOpen;
          bar.classList.toggle('gmui-compact', compactMode);
          renderRow2();
        }

        const tiHeight = nativeTi ? nativeTi.height : 0;
        const barBottom = kbHeight + tiHeight;
        bar.style.bottom = barBottom + 'px';

        // Keep #guac-menu ending above #gmui-bar (when open) so Display options are never blocked.
        const barHeight = barVisible ? Math.ceil(bar.getBoundingClientRect().height || 0) : 0;
        document.documentElement.style.setProperty('--gmui-bar-offset', (barBottom + barHeight) + 'px');

        const visibleHeight = Math.max(160, window.innerHeight - kbHeight);
        drawer.style.maxHeight = Math.max(160, visibleHeight - 68) + 'px';
      });
    }

    const typePill = makePill('Aa', {
      title: 'Toggle mobile keyboard',
      ariaLabel: 'Toggle mobile keyboard',
      keepFocus: false,
      toggle: true
    }, () => {
      const kbHeight = getKeyboardHeight();
      const kbOpen = everSawKeyboardHeight
        ? kbHeight > 40
        : (document.activeElement === rawImeEl && typePill.classList.contains('gmui-active'));

      if (kbOpen) {
        rawImeEl.blur();
        setTypePillActive(false);
      } else {
        resetPad(true);
        if (document.activeElement === rawImeEl) rawImeEl.blur();
        try { rawImeEl.focus({ preventScroll: true }); } catch (_) { rawImeEl.focus(); }
        setTypePillActive(true);
      }
      setTimeout(syncLayout, 100);
      setTimeout(syncLayout, 300);
    });
    typePill.addEventListener('mousedown', (e) => { e.preventDefault(); });

    rawImeEl.addEventListener('focus', () => {
      resetPad(true);
      setTypePillActive(true);
      syncLayout();
    });

    rawImeEl.addEventListener('blur', () => {
      setTypePillActive(false);
      syncLayout();
    });

    const keysPill = makePill('\u2318 Keys', {
      title: 'Toggle special keys bar',
      ariaLabel: 'Toggle special keys bar',
      keepFocus: true,
      toggle: true
    }, () => {
      barVisible = !barVisible;
      bar.classList.toggle('gmui-hidden', !barVisible);
      keysPill.classList.toggle('gmui-active', barVisible);
      keysPill.setAttribute('aria-pressed', String(barVisible));
      syncLayout();
    });

    function setDrawerOpen(open) {
      drawer.classList.toggle('gmui-open', open);
      clipPill.classList.toggle('gmui-active', open);
      clipPill.setAttribute('aria-pressed', String(open));
      if (open) {
        if (document.activeElement && document.activeElement !== clipText) {
          document.activeElement.blur();
        }
        setTimeout(() => clipText.focus(), 30);
      } else {
        clipText.blur();
      }
    }

    const clipPill = makePill('\uD83D\uDCCB Clip', {
      title: 'Toggle clipboard drawer',
      ariaLabel: 'Toggle clipboard drawer',
      keepFocus: false,
      toggle: true
    }, () => {
      setDrawerOpen(!drawer.classList.contains('gmui-open'));
    });

    function toggleGuacMenu() {
      const scope = getClientMenuScope();
      if (!scope) return;
      const willOpen = !scope.menu.shown;
      if (willOpen) {
        if (rawImeEl && document.activeElement === rawImeEl) rawImeEl.blur();
        setDrawerOpen(false);
      }
      safeApply(scope, () => {
        if (willOpen && scope.menu.scrollState) {
          scope.menu.scrollState.left = 0;
          scope.menu.scrollState.top = 0;
        }
        scope.menu.shown = willOpen;
      });
      setMenuPillActive(willOpen);
      const menuEl = document.getElementById('guac-menu') || document.querySelector('.menu');
      if (menuEl) {
        menuEl.style.left = '';
        menuEl.style.transform = '';
        menuEl.style.webkitTransform = '';
        menuEl.scrollLeft = 0;
      }
    }

    const menuPill = makePill('\u2630 Menu', {
      title: 'Toggle Guacamole menu',
      ariaLabel: 'Toggle Guacamole menu',
      keepFocus: false,
      toggle: true
    }, toggleGuacMenu);

    const bsPill = makePill('\u232B', {
      title: 'Backspace (hold to repeat)',
      ariaLabel: 'Backspace',
      repeatable: true,
      toggle: false
    }, () => tapKey(KEYSYMS.BS));

    topBar.append(dragHandle, typePill, bsPill, keysPill, clipPill, menuPill);

    function makeKeyBtn(label, onTap, opts) {
      const o = opts || {};
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'gmui-btn' + (o.accent ? ' gmui-accent' : '') + (o.extraClass ? ' ' + o.extraClass : '');
      b.textContent = label;
      if (o.ariaLabel) b.setAttribute('aria-label', o.ariaLabel);
      if (o.mod) {
        b.dataset.mod = o.mod;
        const active = !!stickyState[o.mod];
        b.classList.toggle('gmui-active', active);
        b.setAttribute('aria-pressed', String(active));
      }
      if (o.allowFocus) b.addEventListener('click', onTap);
      else if (o.repeatable) bindRepeatableTap(b, onTap);
      else bindSwipeSafeTap(b, onTap);
      return b;
    }

    const row1 = document.createElement('div');
    row1.className = 'gmui-row gmui-row-fixed';
    row1.appendChild(makeKeyBtn('Esc', () => tapKey(KEYSYMS.ESC), { ariaLabel: 'Escape' }));
    row1.appendChild(makeKeyBtn('Tab', () => tapKey(KEYSYMS.TAB), { ariaLabel: 'Tab' }));
    MODIFIERS.forEach((mod) => {
      row1.appendChild(makeKeyBtn(
        mod.label,
        () => setSticky(mod.id, !stickyState[mod.id]),
        { mod: mod.id, ariaLabel: mod.label }
      ));
    });

    const row2 = document.createElement('div');
    row2.className = 'gmui-row gmui-row-scroll';

    function renderRow2() {
      row2.textContent = '';
      if (compactMode) {
        MODIFIERS.slice(2).forEach((mod) => {
          row2.appendChild(makeKeyBtn(
            mod.label,
            () => setSticky(mod.id, !stickyState[mod.id]),
            { mod: mod.id, accent: true, ariaLabel: mod.label }
          ));
        });
      }
      (fnMode ? FN_KEYS : NAV_KEYS).forEach(([label, keysym, ariaLabel, repeatable]) => {
        row2.appendChild(makeKeyBtn(label, () => tapKey(keysym), { ariaLabel, repeatable: !!repeatable }));
      });
      const fnBtn = makeKeyBtn('Fn', () => {
        fnMode = !fnMode;
        renderRow2();
        row2.scrollLeft = 0;
      }, { accent: true, ariaLabel: 'Toggle Function keys' });
      fnBtn.classList.toggle('gmui-active', fnMode);
      fnBtn.setAttribute('aria-pressed', String(fnMode));
      row2.appendChild(fnBtn);
    }
    renderRow2();

    bar.append(row1, row2);

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncLayout);
      window.visualViewport.addEventListener('scroll', syncLayout);
    }

    const header = document.createElement('div');
    header.className = 'gmui-clip-header';
    const headerTitle = document.createElement('span');
    headerTitle.textContent = '\u22EE\u22EE Clipboard & Text Input';
    const closeClip = makeKeyBtn('\u2715', () => setDrawerOpen(false), {
      allowFocus: true,
      extraClass: 'gmui-close-btn',
      ariaLabel: 'Close clipboard drawer'
    });
    header.append(headerTitle, closeClip);

    const clipText = document.createElement('textarea');
    clipText.id = 'gmui-clip-text';
    clipText.placeholder = 'Type or paste text here...';
    disableAutocorrect(clipText);

    root.addEventListener('contextmenu', (e) => {
      if (e.target !== clipText) e.preventDefault();
    });

    ['keydown', 'keyup', 'keypress'].forEach((evName) => {
      window.addEventListener(evName, (e) => {
        if (document.activeElement === clipText || e.target === clipText) {
          e.stopImmediatePropagation();
          e.stopPropagation();
        }
      }, true);
    });

    window.addEventListener('pointerdown', (e) => {
      if (document.activeElement === clipText && !drawer.contains(e.target)) {
        clipText.blur();
      }
    }, true);

    const status = document.createElement('div');
    status.id = 'gmui-clip-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    function setStatus(msg) { status.textContent = msg; }

    const actions = document.createElement('div');
    actions.className = 'gmui-clip-actions';
    actions.append(
      makeKeyBtn('Push Remote', () => {
        if (!clipText.value) return setStatus('Nothing to send.');
        setStatus(sendRemoteClipboard(clipText.value) ? 'Sent to remote clipboard.' : 'No active remote session.');
      }, { accent: true, allowFocus: true }),
      makeKeyBtn('Type Keys', () => {
        if (!clipText.value) return setStatus('Nothing to type.');
        releaseAllSticky();
        typeTextKeys(clipText.value);
        setStatus('Typed ' + clipText.value.length + ' characters as keystrokes.');
      }, { accent: true, allowFocus: true }),
      makeKeyBtn('Pull Remote', () => {
        readRemoteClipboard().then((txt) => {
          if (!txt) return setStatus('Remote clipboard is empty (copy something on the remote host first).');
          clipText.value = txt;
          clipText.focus();
          clipText.select();
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt)
              .then(() => setStatus('Pulled remote clipboard & copied to device.'))
              .catch(() => setStatus('Pulled into box above (select & copy manually over HTTP).'));
          } else {
            setStatus('Pulled into box above (select & copy manually over HTTP).');
          }
        });
      }, { allowFocus: true }),
      makeKeyBtn('Clear', () => {
        clipText.value = '';
        setStatus('');
        clipText.focus();
      }, { allowFocus: true })
    );

    drawer.append(header, clipText, actions, status);
    root.append(rawImeEl, topBar, drawer, bar);
    document.body.appendChild(root);

    // Keep overlay visible when Guacamole or the browser enters fullscreen on a specific element.
    function syncFullscreenHost() {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      const host = (fsEl && fsEl !== document.documentElement) ? fsEl : document.body;
      if (host && root.parentNode !== host) {
        host.appendChild(root);
      }
    }
    document.addEventListener('fullscreenchange', syncFullscreenHost);
    document.addEventListener('webkitfullscreenchange', syncFullscreenHost);

    makeDraggable(topBar, dragHandle, 'gmui_topbar_pos');
    makeDraggable(drawer, header, null);

    // Patch Guacamole's clipboardService so unsolicited clipboard reads (on connect, window focus,
    // or opening #guac-menu via Ctrl+Alt+Shift / Menu pill) do NOT call navigator.clipboard.readText(),
    // which triggers Firefox/Safari's blocking "Paste" context menu popup on both desktop and mobile.
    function patchClipboardService(injector, rootScope) {
      try {
        if (!injector.has('clipboardService')) return;
        const cs = injector.get('clipboardService');
        if (!cs || cs._gmuiPatched) return;
        cs._gmuiPatched = true;

        const $q = injector.has('$q') ? injector.get('$q') : null;
        const ClipboardData = injector.has('ClipboardData') ? injector.get('ClipboardData') : null;

        cs.resyncClipboard = function () {
          try { rootScope.$broadcast('clipboardSyncInProgress', false); } catch (_) {}
        };

        cs.getClipboard = function () {
          const dataObj = ClipboardData
            ? new ClipboardData({ type: 'text/plain', data: cachedRemoteClipboard || '' })
            : { type: 'text/plain', data: cachedRemoteClipboard || '' };
          return $q ? $q.resolve(dataObj) : Promise.resolve(dataObj);
        };
      } catch (_) {}
    }

    // Hook official Guacamole Angular events once Angular boots.
    function hookAngularEvents() {
      if (angularHooked) return;
      const injector = getInjector();
      if (!injector) return;
      try {
        const rootScope = injector.get('$rootScope');
        patchClipboardService(injector, rootScope);

        rootScope.$on('guacClipboard', (_evt, arg1, arg2) => {
          extractTextFromClipboardData(arg2 !== undefined ? arg2 : arg1).then((txt) => {
            if (txt) cachedRemoteClipboard = txt;
          });
        });

        // Prevent Guacamole's document-level Guacamole.Keyboard from interfering while our
        // mobile IME or clipboard textarea is focused (same pattern as guacTextInput.js).
        const blockGuacKeyboard = (event) => {
          const active = document.activeElement;
          if (active && (active.id === 'gmui-raw-ime' || active.id === 'gmui-clip-text')) {
            event.preventDefault();
          }
        };
        rootScope.$on('guacBeforeKeydown', blockGuacKeyboard);
        rootScope.$on('guacBeforeKeyup', blockGuacKeyboard);

        // Immediately switch active client target in multi-connection / tiled views.
        rootScope.$on('guacClientFocused', (_evt, mc) => {
          if (isClientConnected(mc)) {
            cachedManagedClient = mc;
            cachedClient = mc.client;
            ensureClientKeyHook(cachedClient);
          }
        });

        // Keep Menu pill state synced even if user opens/closes menu by edge-swipe or shortcut.
        rootScope.$on('guacMenuShown', (_evt, shown) => {
          setMenuPillActive(!!shown);
          if (shown) {
            if (rawImeEl && document.activeElement === rawImeEl) rawImeEl.blur();
            setDrawerOpen(false);
          }
        });

        // Clean up state immediately when navigating away from a client route.
        rootScope.$on('$routeChangeStart', () => {
          clearTypeQueue();
          releaseAllSticky();
          setDrawerOpen(false);
          if (rawImeEl && document.activeElement === rawImeEl) rawImeEl.blur();
        });

        angularHooked = true;
      } catch (_) {}
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        releaseAllSticky();
        setWakeLock(false);
      } else if (wasShown) {
        setWakeLock(true);
      }
    });
    window.addEventListener('blur', releaseAllSticky);

    let wasShown = false;
    let lastNativeOpen = false;

    function updateVisibility() {
      hookAngularEvents();
      const client = resolveClient();
      const show = !isBlockingModalVisible() && !!document.querySelector('.client-view') && !!client;

      if (show !== wasShown) {
        wasShown = show;
        root.style.display = show ? '' : 'none';
        if (show) {
          neutralizeGuacInputSinks();
          setTimeout(neutralizeGuacInputSinks, 100);
          setTimeout(neutralizeGuacInputSinks, 400);
          setMenuPillActive(isGuacMenuOpen());
          setWakeLock(true);
          syncLayout();
        } else {
          cachedClient = null;
          cachedManagedClient = null;
          clearTypeQueue();
          releaseAllSticky();
          setDrawerOpen(false);
          setMenuPillActive(false);
          if (rawImeEl && document.activeElement === rawImeEl) rawImeEl.blur();
          setWakeLock(false);
        }
        return;
      }

      if (show) {
        neutralizeGuacInputSinks();
        setMenuPillActive(isGuacMenuOpen());
        const nativeOpen = !!getVisibleNativeTextInput();
        if (nativeOpen !== lastNativeOpen) {
          lastNativeOpen = nativeOpen;
          syncLayout();
        }
      }
    }

    function onRouteChange() {
      updateVisibility();
      setTimeout(updateVisibility, 80);
      setTimeout(updateVisibility, 300);
    }

    window.addEventListener('hashchange', onRouteChange);
    window.addEventListener('popstate', onRouteChange);
    setInterval(updateVisibility, 1500);
    updateVisibility();
  }

  configureMobileViewport();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildUI);
  else buildUI();
})();
