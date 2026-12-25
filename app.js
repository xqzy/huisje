// Huisje Verlichting — Dutch Web Serial Controller
// Communicates directly over USB Serial (9600 baud) with Huisje_papa.ino

(() => {
  'use strict';

  const MAX_WINDOWS = 5;
  const MAX_NAME_BYTES = 24;
  const MINUTES_PER_DAY = 1440;
  const LOCAL_NAMES_KEY = 'huisje_room_names_v1';

  // Common Arduino Uno & USB-Serial adapter Vendor IDs for smart filtering
  const ARDUINO_USB_FILTERS = [
    { usbVendorId: 0x2341 }, // Arduino LLC
    { usbVendorId: 0x2a03 }, // Arduino.org
    { usbVendorId: 0x1a86 }, // WCH CH340 / CH341 (veel Uno-klonen)
    { usbVendorId: 0x0403 }, // FTDI
    { usbVendorId: 0x10c4 }, // Silicon Labs CP210x
    { usbVendorId: 0x16c0 }, // Van Ooijen / V-USB
  ];

  // Room metadata matching GROUP_HW[0..8] in Huisje_papa.ino
  const ROOMS = [
    { id: 0, name: 'Slaapkamer',          pins: 'pin 0',       isTv: false },
    { id: 1, name: 'Woonkamer (lamp)',    pins: 'pin 2',       isTv: false },
    { id: 2, name: 'Woonkamer (hoofd 1)', pins: 'pin 3',       isTv: false },
    { id: 3, name: 'Woonkamer (TV)',      pins: 'pin 4',       isTv: true  },
    { id: 4, name: 'Woonkamer (hoofd 2)', pins: 'pin 5',       isTv: false },
    { id: 5, name: 'Badkamer',            pins: 'pin 6',       isTv: false },
    { id: 6, name: 'Keuken Achter',       pins: 'pin 7 + 14',  isTv: false },
    { id: 7, name: 'Keuken Voor',         pins: 'pin 11 + 12', isTv: false },
    { id: 8, name: 'Hal',                 pins: 'pin 9',       isTv: false },
  ];

  function createDefaultConfig() {
    return {
      cycleSeconds: 428,
      fastDaytime: true,
      names: ROOMS.map((r) => r.name),
      groups: [
        [{ on: 23 * 60 + 10, off: 23 * 60 + 30 }], // 0: Slaapkamer
        [{ on: 19 * 60 + 30, off: 23 * 60 + 5 }],  // 1: Woonkamer (lamp)
        [{ on: 17 * 60 + 10, off: 23 * 60 + 2 }],  // 2: Woonkamer (hoofd 1)
        [{ on: 19 * 60 + 30, off: 23 * 60 + 0 }],  // 3: Woonkamer (TV)
        [{ on: 17 * 60 + 10, off: 23 * 60 + 2 }],  // 4: Woonkamer (hoofd 2)
        [{ on: 22 * 60 + 50, off: 23 * 60 + 10 }], // 5: Badkamer
        [                                           // 6: Keuken Achter
          { on: 18 * 60 + 0, off: 18 * 60 + 30 },
          { on: 20 * 60 + 0, off: 20 * 60 + 10 },
          { on: 21 * 60 + 0, off: 21 * 60 + 10 },
          { on: 22 * 60 + 0, off: 22 * 60 + 10 },
        ],
        [                                           // 7: Keuken Voor
          { on: 18 * 60 + 0, off: 18 * 60 + 30 },
          { on: 20 * 60 + 0, off: 20 * 60 + 10 },
          { on: 21 * 60 + 0, off: 21 * 60 + 10 },
          { on: 22 * 60 + 0, off: 22 * 60 + 10 },
        ],
        [                                           // 8: Hal
          { on: 15 * 60 + 0,  off: 17 * 60 + 15 },
          { on: 22 * 60 + 55, off: 23 * 60 + 20 },
        ],
      ],
    };
  }

  function cloneConfig(cfg) {
    return {
      cycleSeconds: cfg.cycleSeconds,
      fastDaytime: Boolean(cfg.fastDaytime),
      names: (cfg.names || ROOMS.map((r) => r.name)).map((n, i) =>
        typeof n === 'string' ? n : ROOMS[i].name
      ),
      groups: cfg.groups.map((wins) => wins.map((w) => ({ on: w.on, off: w.off }))),
    };
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Strip control characters & cap to MAX_NAME_BYTES UTF-8 bytes without splitting characters
  function clampNameBytes(raw) {
    const cleaned = String(raw || '').replace(/[\r\n\t\x00-\x1f]/g, ' ');
    const encoder = new TextEncoder();
    let out = '';
    let byteCount = 0;
    for (const ch of cleaned) {
      const len = encoder.encode(ch).length;
      if (byteCount + len > MAX_NAME_BYTES) break;
      out += ch;
      byteCount += len;
    }
    return out;
  }

  function sanitizeNameForSave(raw) {
    return clampNameBytes(raw).trim();
  }

  function loadLocalNamesFallback() {
    try {
      const raw = localStorage.getItem(LOCAL_NAMES_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length === ROOMS.length) {
        return parsed.map((n, i) => sanitizeNameForSave(n) || ROOMS[i].name);
      }
    } catch {}
    return null;
  }

  function saveLocalNamesFallback(names) {
    try {
      localStorage.setItem(LOCAL_NAMES_KEY, JSON.stringify(names));
    } catch {}
  }

  function getRoomName(roomId) {
    const val = state.draftConfig.names?.[roomId];
    return val && val.trim().length > 0 ? val : ROOMS[roomId].name;
  }

  function configsEqual(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function formatMin(totalMin) {
    const m = ((Math.round(totalMin) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    const hh = String(Math.floor(m / 60)).padStart(2, '0');
    const mm = String(m % 60).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  function parseTimeInput(str) {
    if (!str || !str.includes(':')) return null;
    const [hStr, mStr] = str.split(':');
    const h = Number(hStr);
    const m = Number(mStr);
    if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
      return null;
    }
    return h * 60 + m;
  }

  function formatDurationDutch(totalSec) {
    const s = Math.max(1, Math.round(totalSec));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const parts = [];
    if (hrs > 0) parts.push(`${hrs} uur`);
    if (mins > 0) parts.push(`${mins} min`);
    if (secs > 0 && hrs === 0) parts.push(`${secs} sec`);
    return parts.join(' ') || '0 sec';
  }

  function isGroupOnAtMinute(windows, minute) {
    for (const w of windows) {
      if (w.on === w.off) continue;
      if (w.off < w.on) {
        if (minute >= w.on || minute < w.off) return true;
      } else {
        if (minute >= w.on && minute < w.off) return true;
      }
    }
    return false;
  }

  // ----- Serial Transport with Strict Request Queue -----

  class HuisjeSerial {
    constructor() {
      this.port = null;
      this.reader = null;
      this.writer = null;
      this.readLoopActive = false;
      this.rxBuffer = '';
      this.lineWaiters = [];
      this.queue = Promise.resolve();
      this.onUnexpectedDisconnect = null;
      this.readySeen = false;
      this.firmwareVersion = 1;
      this.encoder = new TextEncoder();
    }

    get isOpen() {
      return this.port !== null && this.writer !== null;
    }

    async openAndVerify(port, onStatus) {
      await this.close();
      this.port = port;
      this.rxBuffer = '';
      this.readySeen = false;

      onStatus?.('Poort openen…');
      await port.open({ baudRate: 9600 });

      this.writer = port.writable.getWriter();
      this.reader = port.readable.getReader();
      this.startReadLoop();

      // Opening USB serial resets an Arduino Uno (~1.5–2s bootloader delay).
      // Wait for HUISJE_READY or up to 2.2 seconds, then PING up to 3 times.
      onStatus?.('Wachten tot het huisje opstart (ca. 2 seconden)…');
      await this.waitForReadyOrDelay(2200);

      onStatus?.('Controleren of dit het huisje is…');
      let verified = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const reply = await this.sendExpectLine('PING', (line) => line.startsWith('HUISJE_OK'), 1100);
          if (reply && reply.startsWith('HUISJE_OK')) {
            const match = reply.match(/v(\d+)/);
            this.firmwareVersion = match ? Number(match[1]) : 1;
            verified = true;
            break;
          }
        } catch {
          // Retry briefly
        }
      }

      if (!verified) {
        await this.close();
        return false;
      }

      return true;
    }

    waitForReadyOrDelay(maxMs) {
      if (this.readySeen) return Promise.resolve();
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          this.removeWaiter(waiter);
          resolve();
        }, maxMs);
        const waiter = {
          match: (line) => line.startsWith('HUISJE_READY'),
          onLine: () => {
            clearTimeout(timer);
            this.removeWaiter(waiter);
            // Tiny grace period after boot banner
            setTimeout(resolve, 120);
          },
        };
        this.lineWaiters.push(waiter);
      });
    }

    startReadLoop() {
      this.readLoopActive = true;
      const decoder = new TextDecoder();

      (async () => {
        try {
          while (this.readLoopActive && this.reader) {
            const { value, done } = await this.reader.read();
            if (done) break;
            if (value) {
              this.rxBuffer += decoder.decode(value, { stream: true });
              let nlIdx;
              while ((nlIdx = this.rxBuffer.indexOf('\n')) !== -1) {
                const rawLine = this.rxBuffer.slice(0, nlIdx).replace(/\r/g, '').trim();
                this.rxBuffer = this.rxBuffer.slice(nlIdx + 1);
                if (rawLine.length > 0) {
                  this.dispatchLine(rawLine);
                }
              }
            }
          }
        } catch (err) {
          if (this.readLoopActive) {
            console.warn('Serial read error:', err);
            await this.close();
            this.onUnexpectedDisconnect?.();
          }
        }
      })();
    }

    dispatchLine(line) {
      if (line.startsWith('HUISJE_READY')) {
        this.readySeen = true;
      }
      // Snapshot waiters because callbacks may remove themselves
      for (const waiter of [...this.lineWaiters]) {
        if (waiter.match(line)) {
          waiter.onLine(line);
        }
      }
    }

    removeWaiter(waiter) {
      const idx = this.lineWaiters.indexOf(waiter);
      if (idx !== -1) this.lineWaiters.splice(idx, 1);
    }

    enqueue(taskFn) {
      const run = this.queue.then(taskFn, taskFn);
      this.queue = run.catch(() => {});
      return run;
    }

    async writeLine(cmd) {
      if (!this.writer) throw new Error('Niet verbonden');
      await this.writer.write(this.encoder.encode(`${cmd}\n`));
    }

    sendExpectLine(cmd, matcher, timeoutMs = 2000) {
      return this.enqueue(
        () =>
          new Promise(async (resolve, reject) => {
            if (!this.isOpen) {
              reject(new Error('Niet verbonden'));
              return;
            }
            const timer = setTimeout(() => {
              this.removeWaiter(waiter);
              reject(new Error(`Geen reactie op commando: ${cmd}`));
            }, timeoutMs);

            const waiter = {
              match: matcher,
              onLine: (line) => {
                clearTimeout(timer);
                this.removeWaiter(waiter);
                resolve(line);
              },
            };
            this.lineWaiters.push(waiter);

            try {
              await this.writeLine(cmd);
            } catch (err) {
              clearTimeout(timer);
              this.removeWaiter(waiter);
              reject(err);
            }
          })
      );
    }

    sendGetConfig(timeoutMs = 3500) {
      return this.enqueue(
        () =>
          new Promise(async (resolve, reject) => {
            if (!this.isOpen) {
              reject(new Error('Niet verbonden'));
              return;
            }
            let capturing = false;
            const lines = [];

            const timer = setTimeout(() => {
              this.removeWaiter(waiter);
              reject(new Error('Time-out bij ophalen van het schema'));
            }, timeoutMs);

            const waiter = {
              match: () => true,
              onLine: (line) => {
                if (line === 'BEGIN_CFG') {
                  capturing = true;
                  lines.length = 0;
                  return;
                }
                if (capturing) {
                  if (line === 'END_CFG') {
                    clearTimeout(timer);
                    this.removeWaiter(waiter);
                    resolve(lines);
                  } else {
                    lines.push(line);
                  }
                }
              },
            };
            this.lineWaiters.push(waiter);

            try {
              await this.writeLine('GET');
            } catch (err) {
              clearTimeout(timer);
              this.removeWaiter(waiter);
              reject(err);
            }
          })
      );
    }

    async close() {
      this.readLoopActive = false;
      this.lineWaiters = [];

      if (this.reader) {
        try {
          await this.reader.cancel();
        } catch {}
        try {
          this.reader.releaseLock();
        } catch {}
        this.reader = null;
      }

      if (this.writer) {
        try {
          this.writer.releaseLock();
        } catch {}
        this.writer = null;
      }

      if (this.port) {
        try {
          await this.port.close();
        } catch {}
        this.port = null;
      }
    }
  }

  function parseConfigLines(lines) {
    const cfg = createDefaultConfig();
    let sawNameLines = false;
    for (const line of lines) {
      if (line.startsWith('CYCLE ')) {
        const parts = line.split(' ');
        const sec = Number(parts[1]);
        const fast = Number(parts[2]);
        if (Number.isFinite(sec) && sec >= 30 && sec <= 86400) {
          cfg.cycleSeconds = Math.round(sec);
        }
        cfg.fastDaytime = fast === 1;
      } else if (line.startsWith('GRP ')) {
        const parts = line.split(' ');
        const idx = Number(parts[1]);
        const count = Number(parts[2]);
        if (!Number.isInteger(idx) || idx < 0 || idx >= ROOMS.length) continue;
        const wins = [];
        if (count > 0 && parts[3]) {
          for (const pair of parts[3].split(',')) {
            const [onS, offS] = pair.split('-');
            const on = Number(onS);
            const off = Number(offS);
            if (
              Number.isInteger(on) &&
              Number.isInteger(off) &&
              on >= 0 &&
              on < MINUTES_PER_DAY &&
              off >= 0 &&
              off < MINUTES_PER_DAY &&
              on !== off
            ) {
              wins.push({ on, off });
            }
          }
        }
        cfg.groups[idx] = wins.slice(0, MAX_WINDOWS);
      } else if (line.startsWith('NAME ')) {
        const rest = line.slice(5);
        const spaceIdx = rest.indexOf(' ');
        if (spaceIdx === -1) continue;
        const idx = Number(rest.slice(0, spaceIdx));
        const name = sanitizeNameForSave(rest.slice(spaceIdx + 1));
        if (Number.isInteger(idx) && idx >= 0 && idx < ROOMS.length && name.length > 0) {
          cfg.names[idx] = name;
          sawNameLines = true;
        }
      }
    }
    if (!sawNameLines) {
      const fallbackNames = loadLocalNamesFallback();
      if (fallbackNames) cfg.names = fallbackNames;
    }
    return cfg;
  }

  // ----- Application State -----

  const serial = new HuisjeSerial();

  const state = {
    mode: 'disconnected', // 'disconnected' | 'connecting' | 'connected' | 'demo'
    savedConfig: createDefaultConfig(),
    draftConfig: createDefaultConfig(),
    expandedRoomId: null,
    liveMinute: 20 * 60 + 15, // 20:15 default preview
    liveMask: 0,
    testActive: false,
    testTarget: null, // null | number (0..8) | 'ALL'
    triedWrongPortsCount: 0,
    statusPollTimer: null,
    demoTickTimer: null,
    demoLastTickMs: 0,
    demoSimMs: (20 * 60 + 15) * 60000,
    scrubDebounceTimer: null,
    isSaving: false,
  };

  // ----- DOM Elements -----

  const el = {
    browserWarning: document.getElementById('browser-warning'),
    pill: document.getElementById('connection-pill'),
    pillText: document.getElementById('connection-pill-text'),
    connHelp: document.getElementById('conn-help-text'),
    btnConnect: document.getElementById('btn-connect'),
    btnConnectAll: document.getElementById('btn-connect-all'),
    btnDisconnect: document.getElementById('btn-disconnect'),
    btnDemo: document.getElementById('btn-demo'),
    connBanner: document.getElementById('conn-banner'),
    connBannerTitle: document.getElementById('conn-banner-title'),
    connBannerMsg: document.getElementById('conn-banner-msg'),
    connBannerActions: document.getElementById('conn-banner-actions'),
    btnRetryPort: document.getElementById('btn-retry-port'),

    liveClock: document.getElementById('live-clock'),
    liveLightsCount: document.getElementById('live-lights-count'),
    testModeBanner: document.getElementById('test-mode-banner'),
    testModeLabel: document.getElementById('test-mode-label'),
    btnStopTest: document.getElementById('btn-stop-test'),
    timeScrubber: document.getElementById('time-scrubber'),
    btnTestAll: document.getElementById('btn-test-all'),

    presetButtons: Array.from(document.querySelectorAll('.btn-preset')),
    inputMinutes: document.getElementById('input-minutes'),
    inputSeconds: document.getElementById('input-seconds'),
    chkFastDaytime: document.getElementById('chk-fast-daytime'),
    speedBreakdown: document.getElementById('speed-breakdown'),

    roomsList: document.getElementById('rooms-list'),
    btnResetDefaults: document.getElementById('btn-reset-defaults'),

    saveBar: document.getElementById('save-bar'),
    saveStatusText: document.getElementById('save-status-text'),
    btnDiscard: document.getElementById('btn-discard'),
    btnSave: document.getElementById('btn-save'),
    toast: document.getElementById('toast'),
  };

  let toastTimer = null;
  function showToast(msg, type = 'info') {
    el.toast.textContent = msg;
    el.toast.className = `toast ${type}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.classList.add('hidden');
    }, 4200);
  }

  function setConnBanner(kind, title, msg, showRetry = false) {
    if (!kind) {
      el.connBanner.classList.add('hidden');
      return;
    }
    el.connBanner.className = `conn-banner ${kind}`;
    el.connBannerTitle.textContent = title;
    el.connBannerMsg.textContent = msg;
    el.connBannerActions.classList.toggle('hidden', !showRetry);
  }

  // ----- Connection & Port Detection -----

  async function tryConnectPort(port, labelHint = '') {
    state.mode = 'connecting';
    stopPollingAndDemo();
    renderConnectionUI();

    setConnBanner(
      'info',
      'Bezig met verbinden…',
      labelHint || 'Even geduld terwijl we controleren of dit het huisje is.'
    );

    try {
      const ok = await serial.openAndVerify(port, (stepMsg) => {
        setConnBanner('info', 'Bezig met verbinden…', stepMsg);
      });

      if (!ok) {
        state.mode = 'disconnected';
        state.triedWrongPortsCount += 1;
        renderConnectionUI();
        setConnBanner(
          'error',
          'Op deze poort is het huisje niet gevonden',
          `Geprobeerde poorten: ${state.triedWrongPortsCount}. Zorg dat de USB-kabel goed vastzit en probeer een andere poort in de lijst.`,
          true
        );
        return false;
      }

      setConnBanner('info', 'Huisje gevonden!', 'Huidige instellingen worden opgehaald…');
      const lines = await serial.sendGetConfig();
      const loaded = parseConfigLines(lines);

      state.savedConfig = cloneConfig(loaded);
      state.draftConfig = cloneConfig(loaded);
      state.mode = 'connected';
      state.triedWrongPortsCount = 0;
      state.testActive = false;
      state.testTarget = null;

      setConnBanner(
        'success',
        'Verbonden met het huisje!',
        'Je kunt nu het tijdschema en de snelheid bekijken, lampjes testen en wijzigingen opslaan.'
      );

      await pollArduinoStatusOnce();
      startArduinoStatusPoll();
      renderAll();
      showToast('Verbonden met het huisje!', 'success');
      return true;
    } catch (err) {
      console.error('Connect error:', err);
      await serial.close();
      state.mode = 'disconnected';
      renderConnectionUI();

      let friendly = 'Deze poort kon niet worden geopend. Mogelijk is hij al in gebruik door een ander programma (zoals Arduino IDE) of is dit niet het huisje.';
      if (err && err.name === 'NetworkError') {
        friendly = 'Deze poort is bezet door een ander programma (sluit bijv. Arduino IDE / Serial Monitor) of kies een andere poort.';
      }
      setConnBanner('error', 'Verbinden niet gelukt', friendly, true);
      return false;
    }
  }

  async function requestAndConnect(useFilters) {
    if (!('serial' in navigator)) return;
    try {
      const opts = useFilters ? { filters: ARDUINO_USB_FILTERS } : {};
      const port = await navigator.serial.requestPort(opts);
      await tryConnectPort(port);
    } catch (err) {
      // User cancelled the browser dialog — not an error
      if (err && err.name === 'NotFoundError') return;
      console.error(err);
      showToast('Kon geen poort kiezen.', 'error');
    }
  }

  async function tryAutoReconnect() {
    if (!('serial' in navigator)) return;
    try {
      const grantedPorts = await navigator.serial.getPorts();
      if (!grantedPorts || grantedPorts.length === 0) return;

      setConnBanner(
        'info',
        'Bekende USB-poort gevonden…',
        'Even controleren of het huisje al is aangesloten.'
      );

      for (const port of grantedPorts) {
        const connected = await tryConnectPort(port, 'Bekende poort controleren…');
        if (connected) return;
      }

      // None of the previously remembered ports answered — reset calmly to idle
      state.triedWrongPortsCount = 0;
      setConnBanner(null);
      renderConnectionUI();
    } catch (err) {
      console.warn('Auto-reconnect skipped:', err);
    }
  }

  async function disconnect() {
    stopPollingAndDemo();
    if (state.mode === 'connected') {
      try {
        if (state.testActive) {
          await serial.sendExpectLine('TEST OFF', (l) => l.startsWith('OK_TEST'), 800);
        }
      } catch {}
      await serial.close();
    }
    state.mode = 'disconnected';
    state.testActive = false;
    state.testTarget = null;
    setConnBanner(null);
    renderAll();
  }

  function enterDemoMode() {
    stopPollingAndDemo();
    if (serial.isOpen) {
      serial.close();
    }
    state.mode = 'demo';
    state.testActive = false;
    state.testTarget = null;
    state.demoLastTickMs = performance.now();
    state.demoSimMs = state.liveMinute * 60000;
    setConnBanner(
      'info',
      'Demo-modus actief (geen huisje aangesloten)',
      'Je kunt alles uitproberen en zien hoe de lampjes reageren. Sluit het huisje aan via USB om echt op te slaan.'
    );
    startDemoSimulation();
    renderAll();
  }

  serial.onUnexpectedDisconnect = () => {
    stopPollingAndDemo();
    state.mode = 'disconnected';
    state.testActive = false;
    state.testTarget = null;
    setConnBanner(
      'error',
      'De USB-kabel is losgekoppeld',
      'Sluit de kabel opnieuw aan en klik op "Verbind met huisje" als je nog iets wilt aanpassen.'
    );
    renderAll();
  };

  // ----- Live Polling (Arduino) & Local Clock (Demo) -----

  function stopPollingAndDemo() {
    if (state.statusPollTimer) {
      clearInterval(state.statusPollTimer);
      state.statusPollTimer = null;
    }
    if (state.demoTickTimer) {
      clearInterval(state.demoTickTimer);
      state.demoTickTimer = null;
    }
  }

  async function pollArduinoStatusOnce() {
    if (state.mode !== 'connected' || state.isSaving || !serial.isOpen) return;
    try {
      const line = await serial.sendExpectLine('STATUS', (l) => l.startsWith('STAT '), 1200);
      const parts = line.split(' ');
      const simMin = Number(parts[1]);
      const mask = parseInt(parts[2], 16);
      const inTest = parts[3] === '1';

      if (Number.isInteger(simMin) && simMin >= 0 && simMin < MINUTES_PER_DAY) {
        state.liveMinute = simMin;
      }
      if (Number.isInteger(mask)) {
        state.liveMask = mask;
      }
      if (!inTest && state.testActive) {
        state.testActive = false;
        state.testTarget = null;
        renderTestBanner();
        renderRooms();
      }
      renderLiveIndicators();
    } catch {
      // Ignore transient poll timeout; unexpected disconnect handler covers cable pull
    }
  }

  function startArduinoStatusPoll() {
    stopPollingAndDemo();
    state.statusPollTimer = setInterval(pollArduinoStatusOnce, 1000);
  }

  function computeMultipliers(cfg) {
    const totalSec = Math.max(30, Math.min(86400, cfg.cycleSeconds));
    if (cfg.fastDaytime) {
      const dayRealSec = totalSec * (3 / 19);
      const eveningRealSec = totalSec * (16 / 19);
      return {
        day: 64800 / dayRealSec,
        evening: 21600 / eveningRealSec,
        dayRealSec,
        eveningRealSec,
      };
    }
    const uniform = 86400 / totalSec;
    return {
      day: uniform,
      evening: uniform,
      dayRealSec: totalSec * 0.75,
      eveningRealSec: totalSec * 0.25,
    };
  }

  function updateDemoMask() {
    if (state.testActive) {
      if (state.testTarget === 'ALL') {
        state.liveMask = (1 << ROOMS.length) - 1;
      } else if (typeof state.testTarget === 'number') {
        state.liveMask = 1 << state.testTarget;
      } else {
        state.liveMask = 0;
      }
      return;
    }
    let mask = 0;
    const min = Math.floor(state.demoSimMs / 60000) % MINUTES_PER_DAY;
    state.liveMinute = min;
    for (let i = 0; i < ROOMS.length; i++) {
      if (isGroupOnAtMinute(state.draftConfig.groups[i], min)) {
        mask |= 1 << i;
      }
    }
    state.liveMask = mask;
  }

  function startDemoSimulation() {
    stopPollingAndDemo();
    state.demoLastTickMs = performance.now();
    updateDemoMask();
    renderLiveIndicators();

    state.demoTickTimer = setInterval(() => {
      const now = performance.now();
      const dt = now - state.demoLastTickMs;
      state.demoLastTickMs = now;
      if (!state.testActive) {
        const mult = computeMultipliers(state.draftConfig);
        const isEvening = state.demoSimMs >= 18 * 3600000;
        state.demoSimMs = (state.demoSimMs + dt * (isEvening ? mult.evening : mult.day)) % 86400000;
      }
      updateDemoMask();
      renderLiveIndicators();
    }, 250);
  }

  // ----- House Actions (Save, Reset, Test, Scrub Time) -----

  function hasValidationErrors() {
    for (const name of state.draftConfig.names) {
      if (sanitizeNameForSave(name).length === 0) return true;
    }
    for (const wins of state.draftConfig.groups) {
      for (const w of wins) {
        if (w.on === w.off) return true;
      }
    }
    return state.draftConfig.cycleSeconds < 30 || state.draftConfig.cycleSeconds > 86400;
  }

  async function saveToHouse() {
    // Normalize room names before validation & saving
    state.draftConfig.names = state.draftConfig.names.map((n) => sanitizeNameForSave(n));
    if (hasValidationErrors()) {
      renderRooms();
      renderSaveBar();
      showToast('Controleer eerst de rood gemarkeerde velden.', 'error');
      return;
    }

    if (state.mode === 'demo') {
      state.savedConfig = cloneConfig(state.draftConfig);
      saveLocalNamesFallback(state.savedConfig.names);
      renderAll();
      showToast('Opgeslagen in Demo-modus! Sluit het huisje aan om echt op te slaan.', 'success');
      return;
    }

    if (state.mode !== 'connected') {
      showToast('Verbind eerst met het huisje via USB.', 'error');
      return;
    }

    state.isSaving = true;
    el.btnSave.disabled = true;
    el.btnSave.textContent = 'Bezig met opslaan…';

    try {
      const cfg = state.draftConfig;
      const cycResp = await serial.sendExpectLine(
        `SET_CYCLE ${cfg.cycleSeconds} ${cfg.fastDaytime ? 1 : 0}`,
        (l) => l.startsWith('OK_CYCLE') || l.startsWith('ERR_CYCLE'),
        2000
      );
      if (!cycResp.startsWith('OK_CYCLE')) throw new Error('Snelheid geweigerd');

      for (let i = 0; i < ROOMS.length; i++) {
        const wins = cfg.groups[i];
        const arg = wins.length === 0 ? 'NONE' : wins.map((w) => `${w.on}-${w.off}`).join(',');
        const grpResp = await serial.sendExpectLine(
          `SET_GRP ${i} ${arg}`,
          (l) => l.startsWith(`OK_GRP ${i}`) || l.startsWith('ERR_GRP'),
          2000
        );
        if (!grpResp.startsWith('OK_GRP')) throw new Error(`Ruimte ${cfg.names[i]} geweigerd`);
      }

      let namesSavedOnArduino = false;
      if (serial.firmwareVersion >= 2) {
        for (let i = 0; i < ROOMS.length; i++) {
          const nameResp = await serial.sendExpectLine(
            `SET_NAME ${i} ${cfg.names[i]}`,
            (l) => l.startsWith(`OK_NAME ${i}`) || l.startsWith('ERR_NAME') || l === 'ERR_CMD',
            2000
          );
          if (!nameResp.startsWith('OK_NAME')) throw new Error(`Naam ${cfg.names[i]} geweigerd`);
        }
        namesSavedOnArduino = true;
      }

      const saveResp = await serial.sendExpectLine(
        'SAVE',
        (l) => l === 'OK_SAVE' || l.startsWith('ERR_'),
        2500
      );
      if (saveResp !== 'OK_SAVE') throw new Error('Opslaan in geheugen mislukt');

      saveLocalNamesFallback(cfg.names);
      state.savedConfig = cloneConfig(state.draftConfig);
      if (namesSavedOnArduino) {
        showToast('Opgeslagen! Het huisje onthoudt het schema en alle namen ook zonder USB-kabel.', 'success');
      } else {
        showToast('Schema opgeslagen! Tip: upload de nieuwste Huisje_papa.ino zodat namen ook in het huisje zelf worden bewaard.', 'success');
      }
    } catch (err) {
      console.error('Save failed:', err);
      showToast('Opslaan mislukt. Controleer de USB-kabel en probeer opnieuw.', 'error');
    } finally {
      state.isSaving = false;
      el.btnSave.textContent = 'Opslaan in huisje';
      renderRooms();
      renderSaveBar();
      pollArduinoStatusOnce();
    }
  }

  async function resetToDefaults() {
    const confirmed = window.confirm(
      'Weet je zeker dat je het standaard lichtschema, de standaard namen en de standaard snelheid (7 min) wilt terugzetten?'
    );
    if (!confirmed) return;

    try {
      localStorage.removeItem(LOCAL_NAMES_KEY);
    } catch {}

    if (state.mode === 'connected') {
      state.isSaving = true;
      try {
        await serial.sendExpectLine('RESET', (l) => l === 'OK_RESET', 2500);
        const lines = await serial.sendGetConfig();
        const loaded = parseConfigLines(lines);
        state.savedConfig = cloneConfig(loaded);
        state.draftConfig = cloneConfig(loaded);
        state.testActive = false;
        state.testTarget = null;
        showToast('Standaard schema hersteld en opgeslagen in het huisje.', 'success');
      } catch (err) {
        console.error(err);
        showToast('Herstellen mislukt.', 'error');
      } finally {
        state.isSaving = false;
      }
    } else {
      const def = createDefaultConfig();
      state.draftConfig = cloneConfig(def);
      if (state.mode === 'demo') {
        state.savedConfig = cloneConfig(def);
      }
      showToast('Standaard schema geladen.', 'success');
    }

    renderAll();
  }

  async function toggleTestRoom(target) {
    // target: roomIndex (0..8) or 'ALL' or null (off)
    const turnOff = target === null || (state.testActive && state.testTarget === target);

    if (turnOff) {
      state.testActive = false;
      state.testTarget = null;
      if (state.mode === 'connected') {
        try {
          await serial.sendExpectLine('TEST OFF', (l) => l === 'OK_TEST', 1500);
        } catch {}
        await pollArduinoStatusOnce();
      } else if (state.mode === 'demo') {
        updateDemoMask();
      }
    } else {
      if (state.mode === 'disconnected') {
        showToast('Verbind eerst met het huisje (of open Demo-modus) om lampjes te testen.', 'info');
        return;
      }
      state.testActive = true;
      state.testTarget = target;
      if (state.mode === 'connected') {
        try {
          const cmd = target === 'ALL' ? 'TEST ALL' : `TEST ${target} 1`;
          await serial.sendExpectLine(cmd, (l) => l === 'OK_TEST', 1500);
          await pollArduinoStatusOnce();
        } catch {
          showToast('Kon lampje niet testen.', 'error');
        }
      } else if (state.mode === 'demo') {
        updateDemoMask();
      }
    }

    renderTestBanner();
    renderRooms();
    renderLiveIndicators();
  }

  async function jumpToMinute(minute) {
    const m = Math.max(0, Math.min(1439, Math.round(minute)));
    state.liveMinute = m;
    state.testActive = false;
    state.testTarget = null;

    if (state.mode === 'demo') {
      state.demoSimMs = m * 60000;
      updateDemoMask();
      renderTestBanner();
      renderRooms();
      renderLiveIndicators();
      return;
    }

    if (state.mode === 'connected') {
      try {
        await serial.sendExpectLine(`TIME ${m}`, (l) => l.startsWith('OK_TIME'), 1500);
        await pollArduinoStatusOnce();
        renderTestBanner();
        renderRooms();
      } catch {}
    } else {
      // Allow previewing the cursor even while disconnected
      let mask = 0;
      for (let i = 0; i < ROOMS.length; i++) {
        if (isGroupOnAtMinute(state.draftConfig.groups[i], m)) mask |= 1 << i;
      }
      state.liveMask = mask;
      renderLiveIndicators();
    }
  }

  // ----- Rendering -----

  function renderConnectionUI() {
    const supported = 'serial' in navigator;
    el.browserWarning.classList.toggle('hidden', supported);

    el.btnConnect.disabled = !supported || state.mode === 'connecting';
    el.btnConnectAll.disabled = !supported || state.mode === 'connecting';

    const isConnected = state.mode === 'connected';
    const isDemo = state.mode === 'demo';

    el.btnConnect.classList.toggle('hidden', isConnected);
    el.btnConnectAll.classList.toggle('hidden', isConnected);
    el.btnDisconnect.classList.toggle('hidden', !isConnected && !isDemo);
    el.btnDemo.classList.toggle('hidden', isConnected || isDemo);

    el.btnDisconnect.textContent = isDemo ? 'Demo-modus sluiten' : 'Verbinding verbreken';

    if (isConnected) {
      el.pill.className = 'pill pill-connected';
      el.pillText.textContent = 'Verbonden met huisje';
      el.connHelp.textContent = 'Het huisje is aangesloten via USB. Klaar om het schema aan te passen.';
    } else if (state.mode === 'connecting') {
      el.pill.className = 'pill pill-connecting';
      el.pillText.textContent = 'Bezig met verbinden…';
    } else if (isDemo) {
      el.pill.className = 'pill pill-demo';
      el.pillText.textContent = 'Demo-modus';
      el.connHelp.textContent = 'Je bekijkt de demo-simulatie. Sluit het huisje aan via USB om echt op te slaan.';
    } else {
      el.pill.className = 'pill pill-offline';
      el.pillText.textContent = 'Niet verbonden';
      el.connHelp.textContent = 'Sluit de USB-kabel van het huisje aan op de laptop en klik op de groene knop.';
    }
  }

  function renderTestBanner() {
    if (!state.testActive) {
      el.testModeBanner.classList.add('hidden');
      el.btnTestAll.classList.remove('active');
      el.btnTestAll.textContent = 'Alle lampjes aan (test)';
      return;
    }

    el.testModeBanner.classList.remove('hidden');
    if (state.testTarget === 'ALL') {
      el.testModeLabel.textContent = 'Alle lampjes in het huisje staan nu aan.';
      el.btnTestAll.classList.add('active');
      el.btnTestAll.textContent = 'Alle lampjes uit (stop test)';
    } else {
      el.testModeLabel.textContent = `Alleen "${getRoomName(state.testTarget)}" brandt nu op het huisje.`;
      el.btnTestAll.classList.remove('active');
      el.btnTestAll.textContent = 'Alle lampjes aan (test)';
    }
  }

  function renderLiveIndicators() {
    el.liveClock.textContent = formatMin(state.liveMinute);
    if (document.activeElement !== el.timeScrubber) {
      el.timeScrubber.value = String(state.liveMinute);
    }

    let countOn = 0;
    const pct = (state.liveMinute / MINUTES_PER_DAY) * 100;

    for (let i = 0; i < ROOMS.length; i++) {
      const isOn = Boolean(state.liveMask & (1 << i));
      if (isOn) countOn++;

      const bulb = document.getElementById(`bulb-${i}`);
      if (bulb) bulb.classList.toggle('on', isOn);

      const cursor = document.getElementById(`now-${i}`);
      if (cursor) cursor.style.left = `${pct}%`;
    }

    el.liveLightsCount.textContent =
      countOn === 1 ? '1 groep aan' : `${countOn} groepen aan`;
  }

  function renderSpeedSection() {
    const sec = state.draftConfig.cycleSeconds;
    const fast = state.draftConfig.fastDaytime;

    el.presetButtons.forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.cycle) === sec);
    });

    const mins = Math.floor(sec / 60);
    const remSec = sec % 60;
    if (document.activeElement !== el.inputMinutes) el.inputMinutes.value = String(mins);
    if (document.activeElement !== el.inputSeconds) el.inputSeconds.value = String(remSec);
    el.chkFastDaytime.checked = fast;

    const m = computeMultipliers(state.draftConfig);
    if (fast) {
      el.speedBreakdown.innerHTML =
        `<strong>Verdeling van 1 hele dag (${formatDurationDutch(sec)}):</strong> ` +
        `Overdag (00:00–18:00) duurt ca. <strong>${formatDurationDutch(m.dayRealSec)}</strong> • ` +
        `Avond (18:00–24:00) duurt ca. <strong>${formatDurationDutch(m.eveningRealSec)}</strong>.`;
    } else {
      const perHour = sec / 24;
      el.speedBreakdown.innerHTML =
        `<strong>Gelijkmatige klok (${formatDurationDutch(sec)}):</strong> ` +
        `Alle 24 uren lopen even snel — elk gesimuleerd uur duurt ca. <strong>${formatDurationDutch(perHour)}</strong>.`;
    }
  }

  function buildTimelineSegmentsHtml(windows, isTv) {
    const cls = isTv ? 'timeline-block tv-block' : 'timeline-block';
    let html = '';
    for (const w of windows) {
      if (w.on === w.off) continue;
      if (w.off < w.on) {
        // Overnight split into two segments
        const left1 = (w.on / MINUTES_PER_DAY) * 100;
        const width1 = ((MINUTES_PER_DAY - w.on) / MINUTES_PER_DAY) * 100;
        const width2 = (w.off / MINUTES_PER_DAY) * 100;
        html += `<div class="${cls}" style="left:${left1}%;width:${width1}%" title="${formatMin(w.on)} – 24:00"></div>`;
        if (width2 > 0) {
          html += `<div class="${cls}" style="left:0%;width:${width2}%" title="00:00 – ${formatMin(w.off)}"></div>`;
        }
      } else {
        const left = (w.on / MINUTES_PER_DAY) * 100;
        const width = ((w.off - w.on) / MINUTES_PER_DAY) * 100;
        html += `<div class="${cls}" style="left:${left}%;width:${width}%" title="${formatMin(w.on)} – ${formatMin(w.off)}"></div>`;
      }
    }
    return html;
  }

  function renderRooms() {
    const pct = (state.liveMinute / MINUTES_PER_DAY) * 100;
    const fragments = [];

    for (const room of ROOMS) {
      const wins = state.draftConfig.groups[room.id];
      const rawName = state.draftConfig.names[room.id] ?? room.name;
      const displayName = rawName.trim().length > 0 ? rawName : room.name;
      const isNameEmpty = sanitizeNameForSave(rawName).length === 0;
      const isExpanded = state.expandedRoomId === room.id;
      const isTestingThis = state.testActive && state.testTarget === room.id;
      const isOnNow = Boolean(state.liveMask & (1 << room.id));

      const pillsHtml =
        wins.length === 0
          ? `<span class="time-pill time-pill-off">Blijft uit</span>`
          : wins
              .map(
                (w) =>
                  `<span class="time-pill">${formatMin(w.on)} – ${formatMin(w.off)}</span>`
              )
              .join('');

      let editorHtml = '';
      if (isExpanded) {
        const rowsHtml =
          wins.length === 0
            ? `<p class="muted">Deze ruimte staat nu de hele dag uit. Klik op "+ Extra tijd toevoegen" om een tijd in te stellen.</p>`
            : wins
                .map((w, wIdx) => {
                  const isOvernight = w.off < w.on;
                  const isInvalid = w.on === w.off;
                  return `
                    <div class="window-row">
                      <span class="window-index">Tijd ${wIdx + 1}</span>
                      <label class="time-field">
                        <span>Aan:</span>
                        <input type="time" value="${formatMin(w.on)}" data-room="${room.id}" data-win="${wIdx}" data-field="on" />
                      </label>
                      <label class="time-field">
                        <span>Uit:</span>
                        <input type="time" value="${formatMin(w.off)}" data-room="${room.id}" data-win="${wIdx}" data-field="off" />
                      </label>
                      ${isInvalid ? `<span class="window-error">Aan- en uittijd mogen niet gelijk zijn</span>` : ''}
                      ${!isInvalid && isOvernight ? `<span class="window-note">Loopt door na middernacht</span>` : ''}
                      <button class="btn btn-danger-outline btn-sm" type="button" data-action="remove-win" data-room="${room.id}" data-win="${wIdx}">
                        Verwijder
                      </button>
                    </div>
                  `;
                })
                .join('');

        editorHtml = `
          <div class="room-editor">
            <div class="room-name-editor">
              <label class="room-name-label" for="room-name-input-${room.id}">Naam van deze ruimte:</label>
              <input
                id="room-name-input-${room.id}"
                class="room-name-input"
                type="text"
                maxlength="${MAX_NAME_BYTES}"
                value="${escapeHtml(rawName)}"
                placeholder="${escapeHtml(room.name)}"
                data-room="${room.id}"
                data-field="room-name"
              />
              <span id="room-name-err-${room.id}" class="window-error ${isNameEmpty ? '' : 'hidden'}">Vul een naam in</span>
            </div>
            <div class="window-list">${rowsHtml}</div>
            <div class="editor-footer">
              <div class="editor-footer-left">
                <button class="btn btn-secondary btn-sm" type="button" data-action="add-win" data-room="${room.id}" ${wins.length >= MAX_WINDOWS ? 'disabled' : ''}>
                  + Extra tijd toevoegen
                </button>
                ${
                  wins.length > 0
                    ? `<button class="btn btn-outline btn-sm" type="button" data-action="clear-wins" data-room="${room.id}">Altijd uit</button>`
                    : ''
                }
                ${
                  wins.length >= MAX_WINDOWS
                    ? `<span class="hint-inline">Maximaal ${MAX_WINDOWS} tijdsblokken per ruimte</span>`
                    : ''
                }
              </div>
              <button class="btn btn-primary btn-sm" type="button" data-action="toggle-edit" data-room="${room.id}">
                Klaar
              </button>
            </div>
          </div>
        `;
      }

      fragments.push(`
        <article class="room-card ${isExpanded ? 'is-expanded' : ''} ${isTestingThis ? 'is-testing' : ''}">
          <div class="room-summary">
            <div class="room-info">
              <div class="room-title-row">
                <span id="bulb-${room.id}" class="bulb ${isOnNow ? 'on' : ''}" title="${isOnNow ? 'Lampje is nu aan' : 'Lampje is nu uit'}"></span>
                <span id="room-title-${room.id}" class="room-name">${escapeHtml(displayName)}</span>
                ${room.isTv ? '<span class="tv-badge">TV-effect</span>' : ''}
              </div>
              <div class="room-controls">
                <button class="btn btn-outline btn-sm btn-test ${isTestingThis ? 'active' : ''}" type="button" data-action="test-room" data-room="${room.id}">
                  ${isTestingThis ? 'Stop test' : 'Test lampje'}
                </button>
                <button class="btn btn-secondary btn-sm" type="button" data-action="toggle-edit" data-room="${room.id}">
                  ${isExpanded ? 'Sluiten' : 'Aanpassen'}
                </button>
              </div>
            </div>

            <div class="room-timeline-wrap" data-action="toggle-edit" data-room="${room.id}" title="Klik om naam of tijden aan te passen">
              <div class="timeline-track">
                ${buildTimelineSegmentsHtml(wins, room.isTv)}
                <div id="now-${room.id}" class="timeline-now" style="left:${pct}%"></div>
              </div>
              <div class="time-pills">${pillsHtml}</div>
            </div>
          </div>
          ${editorHtml}
        </article>
      `);
    }

    el.roomsList.innerHTML = fragments.join('');
  }

  function renderSaveBar() {
    const dirty = !configsEqual(state.savedConfig, state.draftConfig);
    const invalid = hasValidationErrors();
    const canSave = (state.mode === 'connected' || state.mode === 'demo') && !state.isSaving && !invalid;

    el.saveBar.classList.toggle('has-changes', dirty);
    el.saveBar.classList.toggle('is-saved', !dirty && state.mode === 'connected');
    el.btnDiscard.classList.toggle('hidden', !dirty);

    if (invalid) {
      el.saveStatusText.textContent = 'Let op: er staat een lege naam of ongeldige tijd ingesteld (aan = uit).';
      el.btnSave.disabled = true;
      return;
    }

    if (state.mode === 'disconnected' || state.mode === 'connecting') {
      el.saveStatusText.textContent = dirty
        ? 'Wijzigingen klaar — verbind eerst met het huisje om op te slaan.'
        : 'Verbind met het huisje om je wijzigingen op te slaan.';
      el.btnSave.disabled = true;
      return;
    }

    if (dirty) {
      el.saveStatusText.textContent =
        state.mode === 'demo'
          ? 'Onopgeslagen wijzigingen (Demo-modus).'
          : 'Er zijn onopgeslagen wijzigingen — klik op "Opslaan in huisje".';
      el.btnSave.disabled = !canSave;
    } else {
      el.saveStatusText.textContent =
        state.mode === 'demo'
          ? 'Demo-modus actief.'
          : 'Alles is opgeslagen in het huisje. De USB-kabel mag er veilig uit.';
      el.btnSave.disabled = true;
    }
  }

  function renderAll() {
    renderConnectionUI();
    renderTestBanner();
    renderSpeedSection();
    renderRooms();
    renderLiveIndicators();
    renderSaveBar();
  }

  // ----- Event Listeners -----

  el.btnConnect.addEventListener('click', () => requestAndConnect(true));
  el.btnConnectAll.addEventListener('click', () => requestAndConnect(false));
  el.btnRetryPort.addEventListener('click', () => requestAndConnect(false));
  el.btnDisconnect.addEventListener('click', disconnect);
  el.btnDemo.addEventListener('click', enterDemoMode);

  el.btnStopTest.addEventListener('click', () => toggleTestRoom(null));
  el.btnTestAll.addEventListener('click', () => toggleTestRoom('ALL'));

  el.timeScrubber.addEventListener('input', () => {
    const m = Number(el.timeScrubber.value);
    state.liveMinute = m;
    el.liveClock.textContent = formatMin(m);
    clearTimeout(state.scrubDebounceTimer);
    state.scrubDebounceTimer = setTimeout(() => {
      jumpToMinute(m);
    }, state.mode === 'connected' ? 140 : 20);
  });

  document.querySelectorAll('[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => {
      jumpToMinute(Number(btn.dataset.jump));
    });
  });

  // Cycle presets & custom duration
  el.presetButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.draftConfig.cycleSeconds = Number(btn.dataset.cycle);
      renderSpeedSection();
      renderSaveBar();
    });
  });

  function updateCustomDurationFromInputs() {
    const mins = Math.max(0, Math.min(1440, parseInt(el.inputMinutes.value, 10) || 0));
    const secs = Math.max(0, Math.min(59, parseInt(el.inputSeconds.value, 10) || 0));
    let total = mins * 60 + secs;
    if (total < 30) total = 30;
    if (total > 86400) total = 86400;
    state.draftConfig.cycleSeconds = total;
    renderSpeedSection();
    renderSaveBar();
  }

  el.inputMinutes.addEventListener('change', updateCustomDurationFromInputs);
  el.inputSeconds.addEventListener('change', updateCustomDurationFromInputs);

  el.chkFastDaytime.addEventListener('change', () => {
    state.draftConfig.fastDaytime = el.chkFastDaytime.checked;
    renderSpeedSection();
    renderSaveBar();
  });

  // Room list click delegation
  el.roomsList.addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;

    const action = target.dataset.action;
    const roomId = Number(target.dataset.room);

    if (action === 'toggle-edit') {
      state.expandedRoomId = state.expandedRoomId === roomId ? null : roomId;
      renderRooms();
    } else if (action === 'test-room') {
      toggleTestRoom(roomId);
    } else if (action === 'add-win') {
      const wins = state.draftConfig.groups[roomId];
      if (wins.length < MAX_WINDOWS) {
        // Suggest a sensible evening default window
        const last = wins[wins.length - 1];
        const nextOn = last ? (last.off + 30) % MINUTES_PER_DAY : 19 * 60;
        const nextOff = (nextOn + 60) % MINUTES_PER_DAY;
        wins.push({ on: nextOn, off: nextOff });
        renderRooms();
        renderSaveBar();
      }
    } else if (action === 'remove-win') {
      const winIdx = Number(target.dataset.win);
      state.draftConfig.groups[roomId].splice(winIdx, 1);
      renderRooms();
      renderSaveBar();
    } else if (action === 'clear-wins') {
      state.draftConfig.groups[roomId] = [];
      renderRooms();
      renderSaveBar();
    }
  });

  // Live room name editing (updates title & save bar without losing input focus)
  el.roomsList.addEventListener('input', (e) => {
    const input = e.target;
    if (input.tagName !== 'INPUT' || input.dataset.field !== 'room-name') return;
    const roomId = Number(input.dataset.room);
    const clamped = clampNameBytes(input.value);
    if (clamped !== input.value) {
      input.value = clamped;
    }
    state.draftConfig.names[roomId] = clamped;

    const titleEl = document.getElementById(`room-title-${roomId}`);
    if (titleEl) {
      titleEl.textContent = clamped.trim().length > 0 ? clamped : ROOMS[roomId].name;
    }
    const errEl = document.getElementById(`room-name-err-${roomId}`);
    if (errEl) {
      errEl.classList.toggle('hidden', clamped.trim().length > 0);
    }
    if (state.testActive && state.testTarget === roomId) {
      renderTestBanner();
    }
    renderSaveBar();
  });

  // Time & room name final edits inside room editor
  el.roomsList.addEventListener('change', (e) => {
    const input = e.target;
    if (input.tagName !== 'INPUT') return;

    if (input.dataset.field === 'room-name') {
      const roomId = Number(input.dataset.room);
      const cleaned = sanitizeNameForSave(input.value);
      input.value = cleaned;
      state.draftConfig.names[roomId] = cleaned;
      renderSaveBar();
      return;
    }

    if (input.type !== 'time') return;
    const roomId = Number(input.dataset.room);
    const winIdx = Number(input.dataset.win);
    const field = input.dataset.field;
    const minutes = parseTimeInput(input.value);
    if (minutes === null) return;

    state.draftConfig.groups[roomId][winIdx][field] = minutes;
    renderRooms();
    renderSaveBar();
    if (state.mode === 'demo') {
      updateDemoMask();
      renderLiveIndicators();
    }
  });

  el.btnSave.addEventListener('click', saveToHouse);
  el.btnDiscard.addEventListener('click', () => {
    state.draftConfig = cloneConfig(state.savedConfig);
    renderAll();
    showToast('Wijzigingen ongedaan gemaakt.');
  });
  el.btnResetDefaults.addEventListener('click', resetToDefaults);

  // Cleanly detect physical USB connect & disconnect for remembered ports
  if ('serial' in navigator) {
    navigator.serial.addEventListener('connect', () => {
      if (state.mode === 'disconnected') {
        tryAutoReconnect();
      }
    });

    navigator.serial.addEventListener('disconnect', (ev) => {
      if (serial.port && ev.target === serial.port) {
        serial.close();
        serial.onUnexpectedDisconnect?.();
      }
    });
  }

  // Register Service Worker for offline desktop app support (HTTPS / localhost only)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  // Initial render + check if an already-permitted Arduino is plugged in
  renderAll();
  tryAutoReconnect();
})();
