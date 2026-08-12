/**
 * content.js — Remex Reminder Bubble
 *
 * Injected into every normal webpage via manifest content_scripts.
 *
 * Responsibilities:
 *   1. Listen for SHOW_REMINDER messages from background.js.
 *   2. Play a brief synthesised "tring-tring" chime via the Web Audio API.
 *   3. Inject a floating bubble card into the host page's Shadow DOM.
 *   4. Enforce the 5-second tick-lock before the acknowledge button activates.
 *   5. On acknowledge click, run the bounce-and-vanish keyframe animation,
 *      then remove the element from the DOM to prevent memory leaks.
 *
 * Security notes (Chrome Web Store review compliance):
 *   - All user-supplied text is set via textContent only (no innerHTML with data).
 *   - No eval(), new Function(), or remote script loading is used anywhere.
 *   - Shadow DOM is 'closed' mode — external scripts cannot reach bubble internals.
 *   - Messages are validated against an explicit allowlist before acting on them.
 *   - The Web Audio API is used purely in-process; no audio files or network calls.
 */

'use strict';

// ── Guard: one listener per document ─────────────────────────
if (!window.__remexInitialised__) {
  window.__remexInitialised__ = true;
  initRemex();
}

function initRemex() {

  // ── Message Listener ──────────────────────────────────────
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    // Strict validation: only accept known message type with a string payload.
    if (
      !message ||
      message.type !== 'SHOW_REMINDER' ||
      typeof message.label !== 'string' ||
      message.label.trim() === ''
    ) {
      return; // Ignore unknown or malformed messages
    }

    // Sanitise: trim and cap length defensively
    const safeLabel = message.label.trim().slice(0, 120);

    playAlertChime();
    showReminderBubble(safeLabel);

    sendResponse({ received: true });
  });

  // ── Alert Chime ───────────────────────────────────────────

  /**
   * Plays a soft two-tone "tring-tring" chime using the Web Audio API.
   *
   * No audio files, no permissions, no network — entirely synthesised in-process.
   * The two beeps mimic a small watch or desk-clock alert:
   *   Beep 1: A5 (880 Hz) — 130 ms
   *   Beep 2: C6 (1047 Hz) — 130 ms, starting 200 ms after the first
   *
   * Each beep has a fast linear attack (10 ms) and smooth decay (50 ms tail)
   * so it never clicks or pops.
   *
   * The AudioContext is closed ~600 ms after creation to free resources.
   */
  function playAlertChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return; // Browser does not support Web Audio — silent fail

      const ctx = new AudioCtx();

      /**
       * Schedule a single beep on the audio graph.
       * @param {number} startTime  - ctx.currentTime offset in seconds
       * @param {number} frequency  - Oscillator frequency in Hz
       * @param {number} duration   - Beep duration in seconds
       * @param {number} peakGain   - Peak amplitude (0–1); keep below 0.4 to stay soft
       */
      function scheduleBeep(startTime, frequency, duration, peakGain) {
        const osc  = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.type = 'sine'; // Sine wave = pure, bell-like tone (no harsh harmonics)
        osc.frequency.setValueAtTime(frequency, startTime);

        // Envelope: silent → peak over 10 ms → sustain → fade over 50 ms
        gain.gain.setValueAtTime(0, startTime);
        gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.01);
        gain.gain.setValueAtTime(peakGain, startTime + duration - 0.05);
        gain.gain.linearRampToValueAtTime(0, startTime + duration);

        osc.start(startTime);
        osc.stop(startTime + duration);
      }

      const t = ctx.currentTime;
      scheduleBeep(t,        880,  0.13, 0.28); // First ting  — A5
      scheduleBeep(t + 0.20, 1047, 0.13, 0.22); // Second ting — C6 (slightly softer)

      // Release the AudioContext after both beeps finish
      setTimeout(() => ctx.close().catch(() => {}), 700);
    } catch (_err) {
      // Non-critical — audio failure must never break the visual reminder
    }
  }

  // ── Bubble Factory ────────────────────────────────────────

  /**
   * Creates and injects the reminder bubble using a Shadow DOM host.
   * Shadow DOM (closed mode) prevents host-page styles from reaching
   * our internals, and prevents our styles from leaking into the host page.
   *
   * @param {string} label  Already-sanitised schedule label to display
   */
  function showReminderBubble(label) {
    // One bubble per label at a time — ignore if already visible
    if (document.querySelector(`remex-alert[data-label="${CSS.escape(label)}"]`)) {
      return;
    }

    // ── Shadow Host element ───────────────────────────────
    const host = document.createElement('remex-alert');
    host.dataset.label = label;
    host.style.cssText = [
      'position:fixed',
      'bottom:28px',
      'right:28px',
      'z-index:2147483647',
      'pointer-events:none',
      'font-family:system-ui,sans-serif'
    ].join(';');

    const shadow = host.attachShadow({ mode: 'closed' });

    // Inject all bubble styles into the isolated Shadow Root
    const styleEl = document.createElement('style');
    styleEl.textContent = getBubbleCSS();
    shadow.appendChild(styleEl);

    // ── Bubble structure ─────────────────────────────────
    const bubble = document.createElement('div');
    bubble.className = 'remex-bubble';
    bubble.setAttribute('role', 'alert');
    bubble.setAttribute('aria-live', 'polite');
    bubble.setAttribute('aria-atomic', 'true');

    // Left section: clock icon + text
    const body = document.createElement('div');
    body.className = 'remex-body';

    const icon = document.createElement('div');
    icon.className = 'remex-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = `
      <svg viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10
                 10-4.48 10-10S17.52 2 12 2zm.5 11H11V7h1.5v4.26
                 l3.5 2.08-.75 1.26-2.75-1.6z"/>
      </svg>`;

    const textWrap = document.createElement('div');
    textWrap.className = 'remex-text';

    const eyebrow = document.createElement('span');
    eyebrow.className = 'remex-eyebrow';
    eyebrow.textContent = 'Time for'; // Static string — safe

    const labelEl = document.createElement('strong');
    labelEl.className = 'remex-label';
    labelEl.textContent = label; // textContent — XSS-safe, no HTML interpretation

    textWrap.append(eyebrow, labelEl);
    body.append(icon, textWrap);

    // Right section: countdown badge + acknowledge tick button
    const controls = document.createElement('div');
    controls.className = 'remex-controls';

    const countdown = document.createElement('div');
    countdown.className = 'remex-countdown';
    countdown.setAttribute('aria-hidden', 'true');
    countdown.textContent = '5';

    const tickBtn = document.createElement('button');
    tickBtn.className = 'remex-tick locked';
    tickBtn.disabled = true;
    tickBtn.setAttribute('aria-label', 'Acknowledge reminder — locked for 5 seconds');
    tickBtn.setAttribute('title', 'Acknowledge (locked for 5 s)');
    tickBtn.setAttribute('type', 'button');
    tickBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>
      </svg>`;

    controls.append(countdown, tickBtn);
    bubble.append(body, controls);
    shadow.appendChild(bubble);
    document.documentElement.appendChild(host);

    // ── 5-second countdown + unlock ──────────────────────
    let secondsLeft = 5;
    const countdownTimer = setInterval(() => {
      secondsLeft -= 1;
      countdown.textContent = secondsLeft > 0 ? String(secondsLeft) : '';

      if (secondsLeft <= 0) {
        clearInterval(countdownTimer);
        unlockTickButton(tickBtn, countdown);
      }
    }, 1000);

    // ── Acknowledge click → bounce-and-vanish animation ───
    tickBtn.addEventListener('click', () => {
      if (tickBtn.disabled) return; // Belt-and-suspenders guard

      tickBtn.disabled = true;

      /*
       * Why we reset `animation` before adding the dismiss class:
       *
       * The slide-in uses `animation-fill-mode: forwards`, which keeps the
       * animation engine in control of `opacity` and `transform` indefinitely.
       * Any attempt to change those properties via transition, inline style,
       * or a new class gets silently overridden by the frozen fill state.
       *
       * Resetting `animation` to `none` inline immediately releases that lock.
       * The following requestAnimationFrame flushes the reset so the browser
       * commits the current rendered state as the new baseline — then we apply
       * the dismiss keyframe animation cleanly from that baseline.
       */
      bubble.style.animation = 'none';

      requestAnimationFrame(() => {
        bubble.classList.add('remex-dismiss');

        bubble.addEventListener('animationend', (e) => {
          if (e.animationName === 'remex-bounce-vanish') {
            host.remove(); // Full DOM teardown — no memory leak
          }
        }, { once: true });
      });
    });
  }

  // ── Helpers ───────────────────────────────────────────────

  /**
   * Unlocks the tick button after the 5-second lock period.
   * Hides the countdown badge and applies the "ready" styling + pop animation.
   */
  function unlockTickButton(btn, countdown) {
    countdown.classList.add('remex-countdown--hidden');

    btn.disabled = false;
    btn.classList.remove('locked');
    btn.classList.add('ready');
    btn.setAttribute('aria-label', 'Acknowledge reminder');
    btn.setAttribute('title', 'Acknowledge');

    // Brief pop animation signals the button is now interactive
    btn.classList.add('remex-pop');
    setTimeout(() => btn.classList.remove('remex-pop'), 400);
  }

  /**
   * Returns the complete CSS for the Shadow Root.
   *
   * All bubble-internal styles live here so the Shadow DOM remains
   * fully self-contained. No external stylesheets, no network requests.
   *
   * Animation design:
   *   Slide-in:       bounce from the right (cubic-bezier overshoot)
   *   Dismiss:        bounce up-right ("I heard you!") then slide right + vanish
   *   Button unlock:  quick scale pop to signal readiness
   */
  function getBubbleCSS() {
    return `
      /* ── Bubble card ────────────────────────────────── */
      .remex-bubble {
        display: flex;
        align-items: center;
        gap: 16px;
        padding: 14px 16px;
        border-radius: 16px;
        background: rgba(15, 17, 23, 0.88);
        backdrop-filter: blur(18px) saturate(180%);
        -webkit-backdrop-filter: blur(18px) saturate(180%);
        border: 1px solid rgba(108, 99, 255, 0.35);
        box-shadow:
          0 8px 32px rgba(0, 0, 0, 0.45),
          0 0 0 1px rgba(255,255,255,0.04) inset,
          0 0 24px rgba(108, 99, 255, 0.15);
        min-width: 280px;
        max-width: 340px;
        pointer-events: all;
        animation: remex-slide-in 0.45s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
        transform-origin: bottom right;
      }

      /* ── Entry animation: slide in from right ─────── */
      @keyframes remex-slide-in {
        from {
          opacity: 0;
          transform: translateX(60px) scale(0.92);
        }
        to {
          opacity: 1;
          transform: translateX(0) scale(1);
        }
      }

      /* ── Dismiss animation: bounce then vanish ────── */
      /*
       * Phase 1 (0–25%):  Pops up-right — "I heard you!" acknowledgement
       * Phase 2 (25–55%): Brief hold at bounced position
       * Phase 3 (55–100%): Slides right, shrinks, fades to transparent
       */
      @keyframes remex-bounce-vanish {
        0% {
          opacity: 1;
          transform: translateX(0) translateY(0) scale(1);
        }
        25% {
          opacity: 1;
          transform: translateX(6px) translateY(-12px) scale(1.07);
        }
        55% {
          opacity: 0.95;
          transform: translateX(5px) translateY(-10px) scale(1.05);
        }
        100% {
          opacity: 0;
          transform: translateX(90px) translateY(0) scale(0.65);
        }
      }

      .remex-bubble.remex-dismiss {
        /* !important overrides the inline animation:none reset cleanly */
        animation: remex-bounce-vanish 0.55s cubic-bezier(0.4, 0, 0.6, 1) forwards !important;
        pointer-events: none;
      }

      /* ── Left body ──────────────────────────────────── */
      .remex-body {
        display: flex;
        align-items: center;
        gap: 12px;
        flex: 1;
        min-width: 0;
      }

      .remex-icon {
        width: 36px;
        height: 36px;
        flex-shrink: 0;
        border-radius: 10px;
        background: linear-gradient(135deg, #6c63ff, #a78bfa);
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 0 14px rgba(108, 99, 255, 0.4);
      }
      .remex-icon svg {
        width: 18px;
        height: 18px;
        fill: #fff;
      }

      .remex-text {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
      }
      .remex-eyebrow {
        font-size: 10px;
        font-weight: 600;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: #8b90a8;
      }
      .remex-label {
        font-size: 13px;
        font-weight: 700;
        color: #e8eaf6;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        display: block;
      }

      /* ── Right controls ─────────────────────────────── */
      .remex-controls {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }

      /* Countdown badge */
      .remex-countdown {
        font-size: 11px;
        font-weight: 700;
        color: #8b90a8;
        min-width: 16px;
        text-align: center;
        transition: opacity 0.3s ease;
      }
      .remex-countdown--hidden {
        opacity: 0;
        pointer-events: none;
      }

      /* Tick button — shared base */
      .remex-tick {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        border: 2px solid transparent;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: background 0.25s ease, box-shadow 0.25s ease, transform 0.15s ease;
        outline: none;
      }
      .remex-tick svg {
        width: 18px;
        height: 18px;
        transition: fill 0.25s ease;
      }

      /* Locked — first 5 seconds */
      .remex-tick.locked {
        background: rgba(139, 144, 168, 0.1);
        border-color: rgba(139, 144, 168, 0.2);
        cursor: not-allowed;
        pointer-events: none;
      }
      .remex-tick.locked svg {
        fill: rgba(139, 144, 168, 0.35);
      }

      /* Ready — after 5 seconds */
      .remex-tick.ready {
        background: linear-gradient(135deg, #4ecca3, #38b2ac);
        border-color: transparent;
        cursor: pointer;
        box-shadow: 0 0 16px rgba(78, 204, 163, 0.45);
      }
      .remex-tick.ready svg {
        fill: #0f1117;
      }
      .remex-tick.ready:hover {
        transform: scale(1.12);
        box-shadow: 0 0 22px rgba(78, 204, 163, 0.65);
      }
      .remex-tick.ready:active {
        transform: scale(0.94);
      }

      /* ── Button unlock pop animation ────────────────── */
      @keyframes remex-pop {
        0%   { transform: scale(1); }
        40%  { transform: scale(1.22); }
        70%  { transform: scale(0.9); }
        100% { transform: scale(1); }
      }
      .remex-pop {
        animation: remex-pop 0.4s ease forwards;
      }
    `;
  }

} // end initRemex()
