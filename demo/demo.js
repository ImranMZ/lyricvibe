/**
 * Live demo harness for Kinetic Lyrics.
 *
 * The demo page is a plain static page: this script provides a small in-memory `chrome.*` shim
 * (storage, runtime messaging) and answers the overlay's lyrics requests with a bundled demo song.
 * The overlay bundle itself is the real production build (`overlay.js`), so the rendering,
 * keyboard shortcuts, HUD, theme switching, offsets and RTL handling are all the real extension.
 */
(function () {
  'use strict';

  var LRC = [
    '[00:01.00]City lights are waking up',
    '[00:04.20]Silver rain on empty streets',
    '[00:07.60]چاندنی رات کا سفر',
    '[00:11.20]Every heartbeat finds the beat',
    '[00:14.60]We are running through the neon',
    '[00:18.20]Chasing colors in the dark',
    '[00:21.80]Every word becomes a rhythm',
    '[00:25.40]Every rhythm leaves a spark',
    '[00:29.00]Hold the moment, let it shimmer',
    '[00:32.60]Let the melody unwind',
    '[00:36.20]خاموشی میں ایک دھن',
    '[00:39.80]Leave the silence far behind',
    '[00:43.40]We are running through the neon',
    '[00:47.00]Neon skyline, you and I',
    '[00:50.60]Every color comes alive',
    '[00:54.20]Underneath the open sky',
  ].join('\n');

  var TRACK = {
    title: 'Neon Skyline',
    artist: 'Kinetic Demo',
    album: 'Live Demo Sessions',
    durationMs: 60000,
    trackKey: 'kinetic demo|neon skyline',
    provider: 'NetEase',
  };

  var INITIAL_TIME = 17.0;

  // -------------------------------------------------------------------------
  // In-memory chrome.storage shim
  // -------------------------------------------------------------------------

  var stores = { local: new Map(), session: new Map() };
  var changeListeners = new Set();

  function notify(areaName, changes) {
    if (Object.keys(changes).length === 0) return;
    changeListeners.forEach(function (fn) {
      try {
        fn(changes, areaName);
      } catch (err) {
        console.warn('[demo] storage listener failed', err);
      }
    });
  }

  function makeArea(areaName) {
    var map = stores[areaName];
    return {
      get: function (keys) {
        var out = {};
        if (keys == null) {
          map.forEach(function (value, key) {
            out[key] = value;
          });
        } else if (typeof keys === 'string') {
          if (map.has(keys)) out[keys] = map.get(keys);
        } else if (Array.isArray(keys)) {
          keys.forEach(function (key) {
            if (map.has(key)) out[key] = map.get(key);
          });
        } else if (typeof keys === 'object') {
          Object.keys(keys).forEach(function (key) {
            out[key] = map.has(key) ? map.get(key) : keys[key];
          });
        }
        return Promise.resolve(out);
      },
      set: function (items) {
        var changes = {};
        Object.keys(items || {}).forEach(function (key) {
          var oldValue = map.get(key);
          var newValue = items[key];
          map.set(key, newValue);
          changes[key] = { oldValue: oldValue, newValue: newValue };
        });
        notify(areaName, changes);
        return Promise.resolve();
      },
      remove: function (keys) {
        var list = Array.isArray(keys) ? keys : [keys];
        var changes = {};
        list.forEach(function (key) {
          if (map.has(key)) {
            changes[key] = { oldValue: map.get(key), newValue: undefined };
            map.delete(key);
          }
        });
        notify(areaName, changes);
        return Promise.resolve();
      },
      clear: function () {
        var changes = {};
        map.forEach(function (value, key) {
          changes[key] = { oldValue: value, newValue: undefined };
        });
        map.clear();
        notify(areaName, changes);
        return Promise.resolve();
      },
    };
  }

  // -------------------------------------------------------------------------
  // Mock runtime + demo "background" responder
  // -------------------------------------------------------------------------

  var messageListeners = new Set();
  var requestSeq = 0;
  var lyricsDelayTimer = null;

  function buildPayload() {
    return {
      track: {
        title: TRACK.title,
        artist: TRACK.artist,
        album: TRACK.album,
        durationMs: TRACK.durationMs,
        trackKey: TRACK.trackKey,
        provider: TRACK.provider,
        hasWordTiming: false,
        synced: true,
      },
      rawSynced: LRC,
      rawPlain: '',
      fetchedAt: Date.now(),
    };
  }

  function emitToOverlay(msg) {
    messageListeners.forEach(function (fn) {
      try {
        fn(msg, { id: 'kinetic-lyrics-demo' }, function () {});
      } catch (err) {
        console.warn('[demo] overlay listener failed', err);
      }
    });
  }

  function scheduleLyrics() {
    if (lyricsDelayTimer !== null) clearTimeout(lyricsDelayTimer);
    emitToOverlay({ type: 'lvx:status', text: 'Loading lyrics…', kind: 'info' });
    lyricsDelayTimer = setTimeout(function () {
      lyricsDelayTimer = null;
      emitToOverlay({ type: 'lvx:lyrics', requestId: ++requestSeq, payload: buildPayload() });
    }, 220);
  }

  function handleOverlayMessage(msg) {
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'lvx:overlay:ready' || msg.type === 'lvx:track-changed' || msg.type === 'lvx:retry') {
      scheduleLyrics();
    }
  }

  var mockChrome = {
    runtime: {
      id: 'kinetic-lyrics-demo',
      lastError: undefined,
      getURL: function (path) {
        return String(path).replace(/^\/+/, '');
      },
      onMessage: {
        addListener: function (fn) {
          messageListeners.add(fn);
        },
        removeListener: function (fn) {
          messageListeners.delete(fn);
        },
        hasListener: function (fn) {
          return messageListeners.has(fn);
        },
      },
      sendMessage: function (msg) {
        handleOverlayMessage(msg);
        return Promise.resolve(undefined);
      },
    },
    storage: {
      local: makeArea('local'),
      session: makeArea('session'),
      onChanged: {
        addListener: function (fn) {
          changeListeners.add(fn);
        },
        removeListener: function (fn) {
          changeListeners.delete(fn);
        },
        hasListener: function (fn) {
          return changeListeners.has(fn);
        },
      },
    },
  };

  try {
    Object.defineProperty(window, 'chrome', {
      value: mockChrome,
      configurable: true,
      writable: true,
    });
  } catch (_err) {
    // Fallback for hosts where `window.chrome` cannot be redefined: patch the existing object.
    var existing = window.chrome && typeof window.chrome === 'object' ? window.chrome : {};
    Object.keys(mockChrome).forEach(function (key) {
      try {
        existing[key] = mockChrome[key];
      } catch (_assignErr) {
        // ignore
      }
    });
  }

  // -------------------------------------------------------------------------
  // Demo page controls (playback + overlay on/off)
  // -------------------------------------------------------------------------

  var audio = document.getElementById('player');
  var playBtn = document.getElementById('demo-play');
  var playIcon = document.getElementById('demo-play-icon');
  var seek = document.getElementById('demo-seek');
  var timeEl = document.getElementById('demo-time');
  var stateEl = document.getElementById('demo-state');
  var lyricsBtn = document.getElementById('demo-lyrics');
  var initialSeekDone = false;
  var overlayVisible = false;

  function fmt(seconds) {
    var s = Math.max(0, Math.floor(seconds || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
  }

  function syncTimeUi() {
    if (!audio) return;
    if (timeEl) timeEl.textContent = fmt(audio.currentTime);
    if (seek && document.activeElement !== seek) seek.value = String(Math.min(audio.currentTime, 60));
  }

  function syncPlayUi() {
    if (!audio || !playBtn) return;
    var playing = !audio.paused && !audio.ended;
    playBtn.classList.toggle('is-playing', playing);
    playBtn.setAttribute('aria-label', playing ? 'Pause demo' : 'Play demo');
    if (playIcon) playIcon.textContent = playing ? '❚❚' : '▶';
    if (stateEl) {
      stateEl.textContent = playing ? 'Playing' : 'Paused';
      stateEl.classList.toggle('is-playing', playing);
    }
  }

  function togglePlay() {
    if (!audio) return;
    if (audio.paused || audio.ended) {
      var p = audio.play();
      if (p && typeof p.catch === 'function') p.catch(function () {});
    } else {
      audio.pause();
    }
  }

  function applyInitialTime() {
    if (!audio || initialSeekDone) return;
    if (audio.readyState < 1) return;
    initialSeekDone = true;
    try {
      audio.currentTime = INITIAL_TIME;
    } catch (_err) {
      // ignore
    }
    syncTimeUi();
  }

  if (audio) {
    if (audio.readyState >= 1) applyInitialTime();
    else audio.addEventListener('loadedmetadata', applyInitialTime, { once: true });

    audio.addEventListener('timeupdate', syncTimeUi);
    audio.addEventListener('seeked', syncTimeUi);
    audio.addEventListener('play', syncPlayUi);
    audio.addEventListener('pause', syncPlayUi);
    audio.addEventListener('ended', syncPlayUi);
    audio.addEventListener('loadedmetadata', syncTimeUi);
  }

  if (playBtn) {
    playBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      togglePlay();
    });
  }

  if (seek && audio) {
    seek.addEventListener('input', function () {
      audio.currentTime = Number(seek.value) || 0;
      syncTimeUi();
    });
    seek.addEventListener('change', function () {
      seek.blur();
    });
  }

  // Clicking the open stage (outside the overlay's own HUD and outside controls) toggles playback.
  document.addEventListener('click', function (ev) {
    var path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
    for (var i = 0; i < path.length; i++) {
      var node = path[i];
      if (!(node instanceof Element)) continue;
      if (node.id === 'lvx-host') return;
      if (node.closest('a, button, input, label, select, textarea')) return;
    }
    togglePlay();
  });

  document.addEventListener('keydown', function (ev) {
    if (ev.code !== 'Space' && ev.key !== ' ') return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    var target = ev.target;
    if (target instanceof Element && target.closest('a, button, input, select, textarea, [contenteditable="true"]')) return;
    ev.preventDefault();
    togglePlay();
  });

  function syncOverlayButton() {
    var visible = Boolean(document.getElementById('lvx-host'));
    if (visible === overlayVisible) return;
    overlayVisible = visible;
    if (!lyricsBtn) return;
    lyricsBtn.textContent = visible ? 'Lyrics on' : 'Show lyrics';
    lyricsBtn.setAttribute('aria-pressed', String(visible));
  }

  function showOverlay() {
    if (document.getElementById('lvx-host')) return;
    var script = document.createElement('script');
    script.src = './overlay.js?t=' + Date.now();
    script.dataset.klOverlay = '1';
    document.body.appendChild(script);
    setTimeout(syncOverlayButton, 50);
  }

  function hideOverlay() {
    var handle = window.__lvxOverlayV2;
    try {
      if (handle && typeof handle.destroy === 'function') handle.destroy();
    } catch (_err) {
      // ignore
    }
    try {
      delete window.__lvxOverlayV2;
    } catch (_err) {
      window.__lvxOverlayV2 = undefined;
    }
    var host = document.getElementById('lvx-host');
    if (host) host.remove();
    syncOverlayButton();
  }

  if (lyricsBtn) {
    lyricsBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (document.getElementById('lvx-host')) hideOverlay();
      else showOverlay();
    });
  }

  setInterval(syncOverlayButton, 400);
  syncPlayUi();
  syncTimeUi();
  syncOverlayButton();

  // Small debug/automation surface for local verification scripts.
  window.__klDemo = {
    audio: audio,
    lrc: LRC,
    payload: buildPayload,
    seekTo: function (seconds) {
      if (audio) audio.currentTime = seconds;
      syncTimeUi();
    },
    scheduleLyrics: scheduleLyrics,
  };
})();
