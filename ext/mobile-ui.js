(function () {
  'use strict';

  var KEYSYMS = {
    ESC: 0xFF1B, TAB: 0xFF09, CTRL: 0xFFE3, ALT: 0xFFE9, SHIFT: 0xFFE1, WIN: 0xFFE7,
    UP: 0xFF52, DOWN: 0xFF54, LEFT: 0xFF51, RIGHT: 0xFF53,
    HOME: 0xFF50, END: 0xFF57, PGUP: 0xFF55, PGDN: 0xFF56,
    INS: 0xFF63, DEL: 0xFFFF, BS: 0xFF08, ENTER: 0xFF0D,
    F1: 0xFFBE, F2: 0xFFBF, F3: 0xFFC0, F4: 0xFFC1, F5: 0xFFC2, F6: 0xFFC3,
    F7: 0xFFC4, F8: 0xFFC5, F9: 0xFFC6, F10: 0xFFC7, F11: 0xFFC8, F12: 0xFFC9
  };

  var SENTINEL = '  ';
  var stickyState = { CTRL: false, ALT: false, SHIFT: false, WIN: false };
  var cachedRemoteClipboard = '';
  var angularHooked = false;
  var barVisible = false;
  var fnMode = false;
  var compactMode = false;
  var rawImeEl = null;
  var imeOpen = false;

  function disableAutocorrect(el) {
    if (!el) return;
    el.setAttribute('autocomplete', 'off');
    el.setAttribute('autocorrect', 'off');
    el.setAttribute('autocapitalize', 'none');
    el.setAttribute('spellcheck', 'false');
    el.setAttribute('enterkeyhint', 'send');
    try { el.spellcheck = false; } catch (e) {}
  }

  function resetSentinel() {
    if (!rawImeEl) return;
    rawImeEl.value = SENTINEL;
    try { rawImeEl.setSelectionRange(SENTINEL.length, SENTINEL.length); } catch (e) {}
  }

  function makeDraggable(targetEl, handleEl, storageKey) {
    var dragging = false, startX = 0, startY = 0, origLeft = 0, origTop = 0;

    function clampAndApply(left, top) {
      var rect = targetEl.getBoundingClientRect();
      var vw = window.visualViewport ? window.visualViewport.width : window.innerWidth;
      var vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      var clampedLeft = Math.min(Math.max(4, left), Math.max(4, vw - rect.width - 4));
      var clampedTop = Math.min(Math.max(4, top), Math.max(4, vh - rect.height - 4));
      targetEl.style.left = clampedLeft + 'px';
      targetEl.style.top = clampedTop + 'px';
      targetEl.style.right = 'auto';
      targetEl.style.bottom = 'auto';
      targetEl.style.transform = 'none';
      return { left: clampedLeft, top: clampedTop };
    }

    if (storageKey) {
      try {
        var saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
        if (saved && typeof saved.left === 'number' && typeof saved.top === 'number') {
          requestAnimationFrame(function () { clampAndApply(saved.left, saved.top); });
        }
      } catch (e) {}
    }

    handleEl.addEventListener('pointerdown', function (e) {
      if (e.target && e.target.tagName === 'BUTTON' && e.target !== handleEl) return;
      dragging = true;
      var rect = targetEl.getBoundingClientRect();
      origLeft = rect.left; origTop = rect.top;
      startX = e.clientX; startY = e.clientY;
      targetEl.style.left = origLeft + 'px';
      targetEl.style.top = origTop + 'px';
      targetEl.style.right = 'auto';
      targetEl.style.bottom = 'auto';
      targetEl.style.transform = 'none';
      if (handleEl.setPointerCapture) {
        try { handleEl.setPointerCapture(e.pointerId); } catch (err) {}
      }
      e.preventDefault();
      e.stopPropagation();
    });

    handleEl.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      clampAndApply(origLeft + (e.clientX - startX), origTop + (e.clientY - startY));
      e.preventDefault();
      e.stopPropagation();
    });

    function endDrag(e) {
      if (!dragging) return;
      dragging = false;
      if (storageKey) {
        var pos = clampAndApply(origLeft + (e.clientX - startX), origTop + (e.clientY - startY));
        try { localStorage.setItem(storageKey, JSON.stringify(pos)); } catch (err) {}
      }
      e.stopPropagation();
    }

    handleEl.addEventListener('pointerup', endDrag);
    handleEl.addEventListener('pointercancel', endDrag);

    function reclamp() {
      if (targetEl.style.transform === 'none') {
        var rect = targetEl.getBoundingClientRect();
        clampAndApply(rect.left, rect.top);
      }
    }
    window.addEventListener('resize', reclamp);
    window.addEventListener('orientationchange', function () { setTimeout(reclamp, 150); });
  }

  function getInjector() {
    try { return window.angular ? window.angular.element(document.body).injector() : null; }
    catch (e) { return null; }
  }

  function getActiveManagedClient() {
    var injector = getInjector();
    if (!injector) return null;
    try {
      var clients = injector.get('guacClientManager').getManagedClients() || {};
      var keys = Object.keys(clients);
      if (!keys.length) return null;
      for (var i = 0; i < keys.length; i++) {
        var mc = clients[keys[i]];
        if (mc && mc.client && mc.clientState && mc.clientState.connectionState === 'CONNECTED') return mc;
      }
      return clients[keys[0]];
    } catch (e) { return null; }
  }

  function getClient() {
    var mc = getActiveManagedClient();
    return mc ? mc.client : null;
  }

  function getClientMenuScope() {
    try {
      var view = document.querySelector('.client-view') || document.querySelector('.menu');
      if (view && window.angular) {
        var scope = window.angular.element(view).scope();
        while (scope) {
          if (scope.menu && typeof scope.menu.shown === 'boolean') return scope;
          scope = scope.$parent;
        }
      }
    } catch (e) {}
    return null;
  }

  function isLoginVisible() {
    var loginEl = document.querySelector('.login-ui');
    if (!loginEl) return false;
    var style = window.getComputedStyle(loginEl);
    return style.display !== 'none' && style.visibility !== 'hidden' && !loginEl.classList.contains('ng-hide');
  }

  function isNativeTextInputVisible() {
    var ti = document.querySelector('.text-input');
    if (!ti) return false;
    var rect = ti.getBoundingClientRect();
    return rect.height > 0 && window.getComputedStyle(ti).display !== 'none';
  }

  function extractTextFromClipboardData(payload) {
    return new Promise(function (resolve) {
      if (!payload) return resolve('');
      var raw = (typeof payload === 'object' && 'data' in payload && !(payload instanceof Blob)) ? payload.data : payload;
      if (!raw) return resolve('');
      if (typeof raw === 'string') return resolve(raw);
      if (raw instanceof Blob) {
        if (raw.text) return raw.text().then(resolve).catch(function () { resolve(''); });
        var reader = new FileReader();
        reader.onload = function () { resolve(reader.result || ''); };
        reader.onerror = function () { resolve(''); };
        reader.readAsText(raw);
        return;
      }
      resolve(String(raw));
    });
  }

  function hookRemoteClipboard() {
    if (angularHooked) return;
    var injector = getInjector();
    if (!injector) return;
    try {
      injector.get('$rootScope').$on('guacClipboard', function (evt, arg1, arg2) {
        extractTextFromClipboardData(arg2 !== undefined ? arg2 : arg1).then(function (txt) {
          if (txt) cachedRemoteClipboard = txt;
        });
      });
      angularHooked = true;
    } catch (e) {}
  }

  function readRemoteClipboard() {
    var attempts = [];
    var mc = getActiveManagedClient();
    if (mc && mc.clipboardData) attempts.push(extractTextFromClipboardData(mc.clipboardData));
    try {
      var nativeEl = document.querySelector('guac-clipboard, .clipboard');
      if (nativeEl && window.angular) {
        var sc = window.angular.element(nativeEl).isolateScope() || window.angular.element(nativeEl).scope();
        if (sc && sc.data) attempts.push(extractTextFromClipboardData(sc.data));
        var nativeTa = nativeEl.querySelector('textarea');
        if (nativeTa && nativeTa.value) attempts.push(Promise.resolve(nativeTa.value));
      }
    } catch (e) {}
    try {
      var injector = getInjector();
      if (injector && injector.has('clipboardService')) {
        var cs = injector.get('clipboardService');
        if (cs && typeof cs.getLocalClipboard === 'function') {
          attempts.push(Promise.resolve(cs.getLocalClipboard()).then(extractTextFromClipboardData).catch(function () { return ''; }));
        }
      }
    } catch (e) {}
    if (cachedRemoteClipboard) attempts.push(Promise.resolve(cachedRemoteClipboard));

    return Promise.all(attempts).then(function (results) {
      for (var i = 0; i < results.length; i++) {
        if (results[i] && results[i].length > 0) {
          cachedRemoteClipboard = results[i];
          return results[i];
        }
      }
      return '';
    });
  }

  function toggleGuacMenu() {
    var scope = getClientMenuScope();
    if (scope) scope.$apply(function () { scope.menu.shown = !scope.menu.shown; });
  }

  function ensureClientKeyHook(client) {
    if (!client || client._gmuiWrapped) return;
    var origSendKey = client.sendKeyEvent.bind(client);
    client._gmuiWrapped = true;
    client.sendKeyEvent = function (pressed, keysym) {
      var isMod = (
        keysym === KEYSYMS.CTRL || keysym === KEYSYMS.ALT ||
        keysym === KEYSYMS.SHIFT || keysym === KEYSYMS.WIN ||
        keysym === 0xFFE4 || keysym === 0xFFEA || keysym === 0xFFE2 || keysym === 0xFFE8
      );
      var hasSticky = stickyState.CTRL || stickyState.ALT || stickyState.SHIFT || stickyState.WIN;

      if (!isMod && hasSticky) {
        if (stickyState.SHIFT && keysym >= 0x0061 && keysym <= 0x007A) keysym -= 0x20;
        else if (!stickyState.SHIFT && (stickyState.CTRL || stickyState.ALT || stickyState.WIN) && keysym >= 0x0041 && keysym <= 0x005A) keysym += 0x20;
      }

      if (pressed && !isMod && hasSticky) {
        Object.keys(stickyState).forEach(function (name) {
          if (stickyState[name]) origSendKey(1, KEYSYMS[name]);
        });
      }

      var res = origSendKey(pressed, keysym);

      if (!pressed && !isMod && hasSticky) {
        setTimeout(releaseAllSticky, 15);
      }
      return res;
    };
  }

  function syncStickyButtonUI(name) {
    var els = document.querySelectorAll('#gmui-bar [data-mod="' + name + '"]');
    for (var i = 0; i < els.length; i++) els[i].classList.toggle('gmui-active', !!stickyState[name]);
  }

  function setSticky(name, active) {
    var client = getClient();
    ensureClientKeyHook(client);
    if (stickyState[name] === active) return;
    stickyState[name] = active;
    syncStickyButtonUI(name);
    if (client) client.sendKeyEvent(active ? 1 : 0, KEYSYMS[name]);
  }

  function releaseAllSticky() {
    Object.keys(stickyState).forEach(function (name) {
      if (stickyState[name]) setSticky(name, false);
    });
  }

  function tapKey(keysym, holdMs) {
    var client = getClient();
    if (!client) return;
    ensureClientKeyHook(client);
    client.sendKeyEvent(1, keysym);
    setTimeout(function () {
      client.sendKeyEvent(0, keysym);
      releaseAllSticky();
    }, holdMs || 40);
  }

  function charToKeysym(ch) {
    if (ch === '\n' || ch === '\r') return KEYSYMS.ENTER;
    if (ch === '\t') return KEYSYMS.TAB;
    var code = ch.codePointAt(0);
    return (code >= 0x20 && code <= 0x7E) ? code : (0x01000000 | code);
  }

  function typeTextKeys(text) {
    var client = getClient();
    if (!client || !text) return;
    ensureClientKeyHook(client);
    var chars = Array.from(text);
    var idx = 0;
    function next() {
      if (idx >= chars.length) return;
      var ks = charToKeysym(chars[idx++]);
      client.sendKeyEvent(1, ks);
      client.sendKeyEvent(0, ks);
      setTimeout(next, 10);
    }
    next();
  }

  function sendRemoteClipboard(text) {
    var client = getClient();
    if (!client) return false;
    try {
      var stream = client.createClipboardStream('text/plain');
      var writer = new window.Guacamole.StringWriter(stream);
      writer.sendText(text);
      writer.sendEnd();
      return true;
    } catch (e) { return false; }
  }

  function bindSwipeSafeTap(el, onTap) {
    var startX = 0, startY = 0, moved = false, lastTouchFire = 0;
    el.addEventListener('mousedown', function (e) { e.preventDefault(); });
    el.addEventListener('touchstart', function (e) {
      if (e.touches && e.touches.length) { startX = e.touches[0].clientX; startY = e.touches[0].clientY; moved = false; }
    }, { passive: true });
    el.addEventListener('touchmove', function (e) {
      if (e.touches && e.touches.length) {
        if (Math.abs(e.touches[0].clientX - startX) > 14 || Math.abs(e.touches[0].clientY - startY) > 14) moved = true;
      }
    }, { passive: true });
    el.addEventListener('touchend', function (e) {
      if (!moved) { e.preventDefault(); lastTouchFire = Date.now(); onTap(); }
    }, { passive: false });
    el.addEventListener('click', function () {
      if (Date.now() - lastTouchFire < 400) return;
      onTap();
    });
  }

  function isolateElementEvents(el) {
    [
      'keydown', 'keyup', 'keypress', 'input', 'beforeinput',
      'compositionstart', 'compositionupdate', 'compositionend',
      'mousedown', 'mouseup', 'touchstart', 'touchend', 'pointerdown', 'pointerup',
      'copy', 'cut', 'paste'
    ].forEach(function (evName) {
      el.addEventListener(evName, function (e) { e.stopPropagation(); }, false);
    });
  }

  function buildUI() {
    if (document.getElementById('gmui-root')) return;

    var root = document.createElement('div');
    root.id = 'gmui-root';
    root.style.display = 'none';

    rawImeEl = document.createElement('input');
    rawImeEl.id = 'gmui-raw-ime';
    rawImeEl.type = 'url';
    rawImeEl.value = SENTINEL;
    disableAutocorrect(rawImeEl);

    var handledKeydown = false;

    rawImeEl.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        handledKeydown = true;
        setTimeout(function () { handledKeydown = false; }, 30);
        tapKey(KEYSYMS.ENTER);
        resetSentinel();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handledKeydown = true;
        setTimeout(function () { handledKeydown = false; }, 30);
        tapKey(KEYSYMS.BS);
        resetSentinel();
      }
    });

    rawImeEl.addEventListener('keyup', function (e) { e.stopPropagation(); });
    rawImeEl.addEventListener('keypress', function (e) { e.stopPropagation(); });

    rawImeEl.addEventListener('input', function (e) {
      e.stopPropagation();
      if (handledKeydown) {
        handledKeydown = false;
        resetSentinel();
        return;
      }
      var val = rawImeEl.value;
      if (e.inputType === 'deleteContentBackward' || val.length < SENTINEL.length) {
        tapKey(KEYSYMS.BS);
      } else if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph' || val.indexOf('\n') !== -1) {
        tapKey(KEYSYMS.ENTER);
      } else {
        var added = val.startsWith(SENTINEL) ? val.slice(SENTINEL.length) : val.replace(/^  /, '');
        if (added) typeTextKeys(added);
      }
      resetSentinel();
    });

    rawImeEl.addEventListener('focus', function () {
      imeOpen = true;
      resetSentinel();
      typePill.classList.add('gmui-active');
    });

    rawImeEl.addEventListener('blur', function () {
      imeOpen = false;
      typePill.classList.remove('gmui-active');
    });

    var topBar = document.createElement('div');
    topBar.id = 'gmui-top-bar';
    isolateElementEvents(topBar);

    var dragHandle = document.createElement('div');
    dragHandle.id = 'gmui-top-drag';
    dragHandle.title = 'Drag to reposition';
    dragHandle.textContent = '\u22EE\u22EE';

    function makePill(label, keepFocus, onTap) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'gmui-pill';
      b.textContent = label;
      if (keepFocus) bindSwipeSafeTap(b, onTap);
      else b.addEventListener('click', onTap);
      return b;
    }

    function syncLayout() {
      var vv = window.visualViewport;
      var kbHeight = vv ? Math.max(0, window.innerHeight - (vv.height + vv.offsetTop)) : 0;
      var clientView = document.querySelector('.client-view');
      if (clientView && vv) clientView.style.height = kbHeight > 80 ? (vv.height + 'px') : '';

      var nativeOpen = isNativeTextInputVisible();
      if (nativeOpen !== compactMode) {
        compactMode = nativeOpen;
        bar.classList.toggle('gmui-compact', compactMode);
        renderRow2();
      }

      var tiHeight = 0;
      if (nativeOpen) {
        var ti = document.querySelector('.text-input');
        if (ti) tiHeight = Math.ceil(ti.getBoundingClientRect().height || 0);
      }

      bar.style.bottom = (kbHeight + tiHeight) + 'px';
      if (vv) drawer.style.maxHeight = Math.max(160, vv.height - 64) + 'px';
    }

    var typePill = makePill('Aa', true, function () {
      if (imeOpen || document.activeElement === rawImeEl) {
        rawImeEl.blur();
      } else {
        resetSentinel();
        try { rawImeEl.focus({ preventScroll: true }); } catch (e) { rawImeEl.focus(); }
        resetSentinel();
      }
      setTimeout(syncLayout, 80);
      setTimeout(syncLayout, 250);
    });
    typePill.title = 'Toggle Android keyboard';

    var keysPill = makePill('\u2318 Keys', true, function () {
      barVisible = !barVisible;
      bar.classList.toggle('gmui-hidden', !barVisible);
      keysPill.classList.toggle('gmui-active', barVisible);
      syncLayout();
    });
    keysPill.title = 'Toggle special keys bar';

    var clipPill = makePill('\uD83D\uDCCB Clip', false, function () {
      var open = !drawer.classList.contains('gmui-open');
      drawer.classList.toggle('gmui-open', open);
      clipPill.classList.toggle('gmui-active', open);
      if (open) {
        if (document.activeElement && document.activeElement !== clipText) document.activeElement.blur();
        setTimeout(function () { clipText.focus(); }, 30);
      } else {
        clipText.blur();
      }
    });

    var menuPill = makePill('\u2630 Menu', false, toggleGuacMenu);

    topBar.appendChild(dragHandle);
    topBar.appendChild(typePill);
    topBar.appendChild(keysPill);
    topBar.appendChild(clipPill);
    topBar.appendChild(menuPill);

    var bar = document.createElement('div');
    bar.id = 'gmui-bar';
    bar.className = 'gmui-hidden';
    isolateElementEvents(bar);

    function makeKeyBtn(label, onTap, opts) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'gmui-btn' + (opts && opts.accent ? ' gmui-accent' : '');
      b.textContent = label;
      if (opts && opts.mod) {
        b.dataset.mod = opts.mod;
        b.classList.toggle('gmui-active', !!stickyState[opts.mod]);
      }
      if (opts && opts.allowFocus) b.addEventListener('click', onTap);
      else bindSwipeSafeTap(b, onTap);
      return b;
    }

    var row1 = document.createElement('div');
    row1.className = 'gmui-row gmui-row-fixed';
    row1.appendChild(makeKeyBtn('Esc', function () { tapKey(KEYSYMS.ESC); }));
    row1.appendChild(makeKeyBtn('Tab', function () { tapKey(KEYSYMS.TAB); }));
    [['CTRL', 'Ctrl'], ['ALT', 'Alt'], ['SHIFT', 'Shift'], ['WIN', '\u229E Win']].forEach(function (pair) {
      row1.appendChild(makeKeyBtn(pair[1], function () { setSticky(pair[0], !stickyState[pair[0]]); }, { mod: pair[0] }));
    });

    var row2 = document.createElement('div');
    row2.className = 'gmui-row gmui-row-scroll';

    var navKeys = [
      ['\u25C0', KEYSYMS.LEFT], ['\u25B2', KEYSYMS.UP], ['\u25BC', KEYSYMS.DOWN], ['\u25B6', KEYSYMS.RIGHT],
      ['Del', KEYSYMS.DEL], ['Home', KEYSYMS.HOME], ['End', KEYSYMS.END],
      ['PgUp', KEYSYMS.PGUP], ['PgDn', KEYSYMS.PGDN], ['Ins', KEYSYMS.INS]
    ];
    var fnKeys = [
      ['F1', KEYSYMS.F1], ['F2', KEYSYMS.F2], ['F3', KEYSYMS.F3], ['F4', KEYSYMS.F4],
      ['F5', KEYSYMS.F5], ['F6', KEYSYMS.F6], ['F7', KEYSYMS.F7], ['F8', KEYSYMS.F8],
      ['F9', KEYSYMS.F9], ['F10', KEYSYMS.F10], ['F11', KEYSYMS.F11], ['F12', KEYSYMS.F12]
    ];

    function renderRow2() {
      row2.innerHTML = '';
      if (compactMode) {
        [['SHIFT', 'Shift'], ['WIN', '\u229E Win']].forEach(function (pair) {
          row2.appendChild(makeKeyBtn(pair[1], function () { setSticky(pair[0], !stickyState[pair[0]]); }, { mod: pair[0], accent: true }));
        });
      }
      (fnMode ? fnKeys : navKeys).forEach(function (pair) {
        row2.appendChild(makeKeyBtn(pair[0], function () { tapKey(pair[1]); }));
      });
      var fnBtn = makeKeyBtn('Fn', function () { fnMode = !fnMode; renderRow2(); row2.scrollLeft = 0; }, { accent: true });
      fnBtn.classList.toggle('gmui-active', fnMode);
      row2.appendChild(fnBtn);
    }
    renderRow2();

    bar.appendChild(row1);
    bar.appendChild(row2);

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncLayout);
      window.visualViewport.addEventListener('scroll', syncLayout);
    }

    var drawer = document.createElement('div');
    drawer.id = 'gmui-clip-drawer';
    isolateElementEvents(drawer);

    var header = document.createElement('div');
    header.className = 'gmui-clip-header';
    header.innerHTML = '<span>\u22EE\u22EE Clipboard &amp; Text Input</span>';
    var closeClip = makeKeyBtn('\u2715', function () {
      drawer.classList.remove('gmui-open');
      clipPill.classList.remove('gmui-active');
      clipText.blur();
    }, { allowFocus: true });
    closeClip.style.flex = '0 0 auto'; closeClip.style.height = '34px'; closeClip.style.minWidth = '34px';
    header.appendChild(closeClip);

    var clipText = document.createElement('textarea');
    clipText.id = 'gmui-clip-text';
    clipText.placeholder = 'Type or paste text here...';
    disableAutocorrect(clipText);
    isolateElementEvents(clipText);

    ['keydown', 'keyup', 'keypress'].forEach(function (evName) {
      window.addEventListener(evName, function (e) {
        if (document.activeElement === clipText || e.target === clipText) {
          e.stopImmediatePropagation();
          e.stopPropagation();
        }
      }, true);
    });

    ['pointerdown', 'mousedown', 'touchstart'].forEach(function (evName) {
      window.addEventListener(evName, function (e) {
        if (document.activeElement === clipText && e.target !== clipText) clipText.blur();
      }, true);
    });

    var status = document.createElement('div');
    status.id = 'gmui-clip-status';
    function setStatus(msg) { status.textContent = msg; }

    var actions = document.createElement('div');
    actions.className = 'gmui-clip-actions';
    actions.appendChild(makeKeyBtn('Push Remote', function () {
      if (!clipText.value) return setStatus('Nothing to send.');
      setStatus(sendRemoteClipboard(clipText.value) ? 'Sent to remote clipboard.' : 'No active remote session.');
    }, { accent: true, allowFocus: true }));
    actions.appendChild(makeKeyBtn('Type Keys', function () {
      if (!clipText.value) return setStatus('Nothing to type.');
      typeTextKeys(clipText.value);
      setStatus('Typed ' + clipText.value.length + ' characters as keystrokes.');
    }, { accent: true, allowFocus: true }));
    actions.appendChild(makeKeyBtn('Pull Remote', function () {
      readRemoteClipboard().then(function (txt) {
        if (!txt) return setStatus('Remote clipboard is empty (copy something on the remote host first).');
        clipText.value = txt; clipText.focus(); clipText.select();
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(function () { setStatus('Pulled remote clipboard & copied to device.'); })
            .catch(function () { setStatus('Pulled into box above (select & copy manually over HTTP).'); });
        } else {
          setStatus('Pulled into box above (select & copy manually over HTTP).');
        }
      });
    }, { allowFocus: true }));
    actions.appendChild(makeKeyBtn('Clear', function () {
      clipText.value = ''; setStatus(''); clipText.focus();
    }, { allowFocus: true }));

    drawer.appendChild(header);
    drawer.appendChild(clipText);
    drawer.appendChild(actions);
    drawer.appendChild(status);

    root.appendChild(rawImeEl);
    root.appendChild(topBar);
    root.appendChild(drawer);
    root.appendChild(bar);
    document.body.appendChild(root);

    makeDraggable(topBar, dragHandle, 'gmui_topbar_pos');
    makeDraggable(drawer, header, null);

    function updateVisibility() {
      hookRemoteClipboard();
      var client = getClient();
      if (client) ensureClientKeyHook(client);
      var show = !isLoginVisible() && !!document.querySelector('.client-view') && !!client;
      root.style.display = show ? '' : 'none';
      if (show) syncLayout();
    }
    window.addEventListener('hashchange', updateVisibility);
    setInterval(updateVisibility, 1000);
    updateVisibility();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildUI);
  else buildUI();
})();
