(function () {
  'use strict';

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

  const SENTINEL = '  ';
  const DRAG_THRESHOLD_PX = 4;
  const SWIPE_THRESHOLD_PX = 14;
  const stickyState = { CTRL: false, ALT: false, SHIFT: false, WIN: false };

  let cachedRemoteClipboard = '';
  let angularHooked = false;
  let barVisible = false;
  let fnMode = false;
  let compactMode = false;
  let imeOpen = false;
  let rawImeEl = null;

  function disableAutocorrect(el) {
    if (!el) return;
    el.setAttribute('autocomplete', 'off');
    el.setAttribute('autocorrect', 'off');
    el.setAttribute('autocapitalize', 'none');
    el.setAttribute('spellcheck', 'false');
    el.setAttribute('enterkeyhint', 'send');
    try { el.spellcheck = false; } catch (_) {}
  }

  function resetSentinel() {
    if (!rawImeEl) return;
    rawImeEl.value = SENTINEL;
    try { rawImeEl.setSelectionRange(SENTINEL.length, SENTINEL.length); } catch (_) {}
  }

  function hasActiveSticky() {
    return stickyState.CTRL || stickyState.ALT || stickyState.SHIFT || stickyState.WIN;
  }

  function getViewportBounds() {
    const vv = window.visualViewport;
    if (vv) {
      return {
        left: vv.offsetLeft,
        top: vv.offsetTop,
        width: vv.width,
        height: vv.height
      };
    }
    return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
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

  function getActiveManagedClient() {
    const injector = getInjector();
    if (!injector) return null;
    try {
      const clients = injector.get('guacClientManager').getManagedClients() || {};
      const values = Object.values(clients);
      if (!values.length) return null;
      return values.find((mc) => mc && mc.client && mc.clientState && mc.clientState.connectionState === 'CONNECTED') || values[0];
    } catch (_) {
      return null;
    }
  }

  function getClient() {
    const mc = getActiveManagedClient();
    return mc ? mc.client : null;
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

  function isLoginVisible() {
    const loginEl = document.querySelector('.login-ui');
    if (!loginEl) return false;
    const style = window.getComputedStyle(loginEl);
    return style.display !== 'none' && style.visibility !== 'hidden' && !loginEl.classList.contains('ng-hide');
  }

  function isNativeTextInputVisible() {
    const ti = document.querySelector('.text-input');
    if (!ti) return false;
    const rect = ti.getBoundingClientRect();
    return rect.height > 0 && window.getComputedStyle(ti).display !== 'none';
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

  function hookRemoteClipboard() {
    if (angularHooked) return;
    const injector = getInjector();
    if (!injector) return;
    try {
      injector.get('$rootScope').$on('guacClipboard', (_evt, arg1, arg2) => {
        extractTextFromClipboardData(arg2 !== undefined ? arg2 : arg1).then((txt) => {
          if (txt) cachedRemoteClipboard = txt;
        });
      });
      angularHooked = true;
    } catch (_) {}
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

    try {
      const injector = getInjector();
      if (injector && injector.has('clipboardService')) {
        const cs = injector.get('clipboardService');
        if (cs && typeof cs.getLocalClipboard === 'function') {
          attempts.push(
            Promise.resolve(cs.getLocalClipboard())
              .then(extractTextFromClipboardData)
              .catch(() => '')
          );
        }
      }
    } catch (_) {}

    if (cachedRemoteClipboard) attempts.push(Promise.resolve(cachedRemoteClipboard));

    return Promise.all(attempts).then((results) => {
      const found = results.find((txt) => txt && txt.length > 0) || '';
      if (found) cachedRemoteClipboard = found;
      return found;
    });
  }

  function toggleGuacMenu() {
    const scope = getClientMenuScope();
    if (scope) scope.$apply(() => { scope.menu.shown = !scope.menu.shown; });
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
        setTimeout(releaseAllSticky, 15);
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
    const client = getClient();
    ensureClientKeyHook(client);
    if (stickyState[name] === active) return;
    stickyState[name] = active;
    syncStickyButtonUI(name);
    if (client) client.sendKeyEvent(active ? 1 : 0, KEYSYMS[name]);
  }

  function releaseAllSticky() {
    Object.keys(stickyState).forEach((name) => {
      if (stickyState[name]) setSticky(name, false);
    });
  }

  function tapKey(keysym, holdMs) {
    const client = getClient();
    if (!client) return;
    ensureClientKeyHook(client);
    client.sendKeyEvent(1, keysym);
    setTimeout(() => {
      client.sendKeyEvent(0, keysym);
    }, holdMs || 40);
  }

  function charToKeysym(ch) {
    if (ch === '\n' || ch === '\r') return KEYSYMS.ENTER;
    if (ch === '\t') return KEYSYMS.TAB;
    const code = ch.codePointAt(0);
    return (code >= 0x20 && code <= 0x7E) ? code : (0x01000000 | code);
  }

  function typeTextKeys(text) {
    const client = getClient();
    if (!client || !text) return;
    ensureClientKeyHook(client);
    const chars = Array.from(text.replace(/\r\n?/g, '\n'));
    let idx = 0;

    function next() {
      if (idx >= chars.length) return;
      const ks = charToKeysym(chars[idx++]);
      client.sendKeyEvent(1, ks);
      client.sendKeyEvent(0, ks);
      if (idx < chars.length) setTimeout(next, 10);
    }
    next();
  }

  function sendRemoteClipboard(text) {
    const client = getClient();
    if (!client) return false;
    try {
      const stream = client.createClipboardStream('text/plain');
      const writer = new window.Guacamole.StringWriter(stream);
      writer.sendText(text);
      writer.sendEnd();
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

    // Prevent stealing focus from the hidden IME input when tapping keys.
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

  function isolateRootEvents(root) {
    const events = [
      'keydown', 'keyup', 'keypress', 'input', 'beforeinput',
      'compositionstart', 'compositionupdate', 'compositionend',
      'mousedown', 'mouseup', 'touchstart', 'touchend', 'pointerdown', 'pointerup',
      'copy', 'cut', 'paste'
    ];
    events.forEach((evName) => {
      root.addEventListener(evName, (e) => { e.stopPropagation(); }, false);
    });
  }

  function buildUI() {
    if (document.getElementById('gmui-root')) return;

    const root = document.createElement('div');
    root.id = 'gmui-root';
    root.style.display = 'none';
    isolateRootEvents(root);

    // Hidden raw IME input: type="url" disables predictive composing on Android Gboard.
    rawImeEl = document.createElement('input');
    rawImeEl.id = 'gmui-raw-ime';
    rawImeEl.type = 'url';
    rawImeEl.value = SENTINEL;
    rawImeEl.tabIndex = -1;
    rawImeEl.setAttribute('aria-hidden', 'true');
    disableAutocorrect(rawImeEl);

    let handledKeydown = false;
    let handledTimer = null;

    function markKeydownHandled() {
      handledKeydown = true;
      if (handledTimer) clearTimeout(handledTimer);
      handledTimer = setTimeout(() => {
        handledKeydown = false;
        handledTimer = null;
      }, 80);
    }

    rawImeEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        markKeydownHandled();
        tapKey(KEYSYMS.ENTER);
        resetSentinel();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        markKeydownHandled();
        tapKey(KEYSYMS.BS);
        resetSentinel();
      }
    });

    rawImeEl.addEventListener('input', (e) => {
      if (handledKeydown) {
        handledKeydown = false;
        if (handledTimer) { clearTimeout(handledTimer); handledTimer = null; }
        resetSentinel();
        return;
      }
      const val = rawImeEl.value;
      if (e.inputType === 'deleteContentBackward' || val.length < SENTINEL.length) {
        tapKey(KEYSYMS.BS);
      } else if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph' || val.includes('\n')) {
        tapKey(KEYSYMS.ENTER);
      } else {
        const added = val.startsWith(SENTINEL) ? val.slice(SENTINEL.length) : val.replace(/^ /, '');
        if (added) typeTextKeys(added);
      }
      resetSentinel();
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
      if (opts.keepFocus) bindSwipeSafeTap(b, onTap);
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

    let layoutQueued = false;
    function syncLayout() {
      if (layoutQueued) return;
      layoutQueued = true;
      requestAnimationFrame(() => {
        layoutQueued = false;
        const vv = window.visualViewport;
        const kbHeight = vv ? Math.max(0, window.innerHeight - (vv.height + vv.offsetTop)) : 0;
        const clientView = document.querySelector('.client-view');
        if (clientView && vv) {
          clientView.style.height = kbHeight > 80 ? (vv.height + 'px') : '';
        }

        const nativeOpen = isNativeTextInputVisible();
        if (nativeOpen !== compactMode) {
          compactMode = nativeOpen;
          bar.classList.toggle('gmui-compact', compactMode);
          renderRow2();
        }

        let tiHeight = 0;
        if (nativeOpen) {
          const ti = document.querySelector('.text-input');
          if (ti) tiHeight = Math.ceil(ti.getBoundingClientRect().height || 0);
        }

        bar.style.bottom = (kbHeight + tiHeight) + 'px';
        if (vv) drawer.style.maxHeight = Math.max(160, vv.height - 68) + 'px';
      });
    }

    const typePill = makePill('Aa', {
      title: 'Toggle mobile keyboard',
      ariaLabel: 'Toggle mobile keyboard',
      keepFocus: true,
      toggle: true
    }, () => {
      if (imeOpen || document.activeElement === rawImeEl) {
        rawImeEl.blur();
      } else {
        resetSentinel();
        try { rawImeEl.focus({ preventScroll: true }); } catch (_) { rawImeEl.focus(); }
        resetSentinel();
      }
      setTimeout(syncLayout, 100);
      setTimeout(syncLayout, 300);
    });

    rawImeEl.addEventListener('focus', () => {
      imeOpen = true;
      resetSentinel();
      typePill.classList.add('gmui-active');
      typePill.setAttribute('aria-pressed', 'true');
      syncLayout();
    });

    rawImeEl.addEventListener('blur', () => {
      imeOpen = false;
      typePill.classList.remove('gmui-active');
      typePill.setAttribute('aria-pressed', 'false');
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

    const menuPill = makePill('\u2630 Menu', {
      title: 'Toggle Guacamole menu',
      ariaLabel: 'Toggle Guacamole menu',
      keepFocus: false,
      toggle: false
    }, toggleGuacMenu);

    topBar.append(dragHandle, typePill, keysPill, clipPill, menuPill);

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
      (fnMode ? FN_KEYS : NAV_KEYS).forEach(([label, keysym, ariaLabel]) => {
        row2.appendChild(makeKeyBtn(label, () => tapKey(keysym), { ariaLabel }));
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

    // Block Guacamole's window-level keyboard listeners while typing in the clipboard textarea.
    ['keydown', 'keyup', 'keypress'].forEach((evName) => {
      window.addEventListener(evName, (e) => {
        if (document.activeElement === clipText || e.target === clipText) {
          e.stopImmediatePropagation();
          e.stopPropagation();
        }
      }, true);
    });

    // Blur textarea only when tapping outside the drawer (so drawer buttons stay responsive).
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

    makeDraggable(topBar, dragHandle, 'gmui_topbar_pos');
    makeDraggable(drawer, header, null);

    // Prevent stuck modifiers on remote host when switching mobile apps or tabs.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) releaseAllSticky();
    });
    window.addEventListener('blur', releaseAllSticky);

    let wasShown = false;
    let lastNativeOpen = false;

    function updateVisibility() {
      hookRemoteClipboard();
      const client = getClient();
      if (client) ensureClientKeyHook(client);

      const show = !isLoginVisible() && !!document.querySelector('.client-view') && !!client;
      if (show !== wasShown) {
        wasShown = show;
        root.style.display = show ? '' : 'none';
        if (show) {
          syncLayout();
        } else {
          releaseAllSticky();
          setDrawerOpen(false);
          const clientView = document.querySelector('.client-view');
          if (clientView) clientView.style.height = '';
        }
        return;
      }

      if (show) {
        const nativeOpen = isNativeTextInputVisible();
        if (nativeOpen !== lastNativeOpen) {
          lastNativeOpen = nativeOpen;
          syncLayout();
        }
      }
    }

    window.addEventListener('hashchange', updateVisibility);
    setInterval(updateVisibility, 1000);
    updateVisibility();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildUI);
  else buildUI();
})();
