/**
 * content.js — Remex Reminder Bubble
 *
 * Injected into every normal webpage (via manifest content_scripts).
 * Responsibilities:
 *   1. Listen for SHOW_REMINDER messages from background.js.
 *   2. Inject a floating "bubble" card into the host page's DOM.
 *   3. Enforce the 5-second tick-lock before the acknowledge button activates.
 *   4. On acknowledge click, start the 5-second CSS fade-out, then remove the element.
 *
 * Design decisions:
 *   - Uses Shadow DOM so host-page styles cannot bleed in or out.
 *   - Guards against duplicate bubbles (one at a time per label).
 *   - Fully self-contained: no external dependencies.
 */

'use strict';

// ── Guard: Prevent duplicate listener injection ───────────────
// Chrome can call content scripts multiple times; we only want one listener.
if (!window.__remexInitialised__) {
  window.__remexInitialised__ = true;
  initRemex();
}

function initRemex() {

  // ── Message Listener ──────────────────────────────────────
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type !== 'SHOW_REMINDER') return;

    showReminderBubble(message.label);
    sendResponse({ received: true });
  });

  // ── Bubble Factory ────────────────────────────────────────

  /**
   * Creates and injects the reminder bubble.
   * Uses a Shadow DOM host (<remex-alert>) so that none of the host page's
   * CSS rules can interfere with our carefully crafted styles.
   *
   * @param {string} label  The schedule label to display, e.g. "MERN Stack Practice"
   */
  function showReminderBubble(label) {
    // ── Prevent duplicates ────────────────────────────────
    // If a bubble for this exact label is already visible, skip.
    if (document.querySelector(`remex-alert[data-label="${CSS.escape(label)}"]`)) {
      return;
    }

    // ── Create Shadow Host ────────────────────────────────
    const host = document.createElement('remex-alert');
    host.dataset.label = label;
    // Position the host element; all visual styling lives inside the shadow root
    host.style.cssText = [
      'position: fixed',
      'bottom: 28px',
      'right: 28px',
      'z-index: 2147483647',  // Maximum possible z-index
      'pointer-events: none', // Host is invisible — shadow children handle events
      'font-family: system-ui, sans-serif'
    ].join(';');

    const shadow = host.attachShadow({ mode: 'closed' });

    // ── Inject Styles into Shadow Root ────────────────────
    const style = document.createElement('style');
    style.textContent = getBubbleCSS();
    shadow.appendChild(style);

    // ── Build Bubble Markup ───────────────────────────────
    const bubble = document.createElement('div');
    bubble.className = 'remex-bubble';
    bubble.setAttribute('role', 'alert');
    bubble.setAttribute('aria-live', 'polite');

    // Left section: icon + text
    const body = document.createElement('div');
    body.className = 'remex-body';

    const icon = document.createElement('div');
    icon.className = 'remex-icon';
    icon.innerHTML = `
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10
                 10-4.48 10-10S17.52 2 12 2zm.5 11H11V7h1.5v4.26
                 l3.5 2.08-.75 1.26-2.75-1.6z"/>
      </svg>`;

    const textWrap = document.createElement('div');
    textWrap.className = 'remex-text';

    const eyebrow = document.createElement('span');
    eyebrow.className = 'remex-eyebrow';
    eyebrow.textContent = 'Time for';

    const labelEl = document.createElement('strong');
    labelEl.className = 'remex-label';
    // Sanitize by using textContent (prevents XSS)
    labelEl.textContent = label;

    textWrap.append(eyebrow, labelEl);
    body.append(icon, textWrap);

    // Right section: countdown + tick button
    const controls = document.createElement('div');
    controls.className = 'remex-controls';

    // Countdown ring / timer badge
    const countdown = document.createElement('div');
    countdown.className = 'remex-countdown';
    countdown.setAttribute('aria-hidden', 'true');
    countdown.textContent = '5';

    // Tick button — disabled for the first 5 seconds
    const tickBtn = document.createElement('button');
    tickBtn.className = 'remex-tick locked';
    tickBtn.disabled = true;
    tickBtn.setAttribute('aria-label', 'Acknowledge reminder (available in 5 seconds)');
    tickBtn.setAttribute('title', 'Acknowledge (locked for 5 s)');
    tickBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>
      </svg>`;

    controls.append(countdown, tickBtn);
    bubble.append(body, controls);
    shadow.appendChild(bubble);
    document.documentElement.appendChild(host);

    // ── 5-Second Unlock Timer ─────────────────────────────
    let secondsLeft = 5;
    const countdownTimer = setInterval(() => {
      secondsLeft -= 1;
      countdown.textContent = secondsLeft > 0 ? secondsLeft : '';

      if (secondsLeft <= 0) {
        clearInterval(countdownTimer);
        unlockTickButton(tickBtn, countdown);
      }
    }, 1000);

    // ── Acknowledge Handler ───────────────────────────────
    tickBtn.addEventListener('click', () => {
      if (tickBtn.disabled) return; // Extra safety guard

      // Disable the button immediately to prevent double-clicks
      tickBtn.disabled = true;
      tickBtn.classList.add('confirming');

      // Trigger the 5-second CSS fade-out transition
      bubble.classList.add('remex-fade-out');

      // After the transition ends, remove the host element from the DOM
      // The CSS transition is 5000ms; we wait 5100ms for safety margin
      setTimeout(() => {
        host.remove();
      }, 5100);
    });
  }

  // ── Helpers ───────────────────────────────────────────────

  /**
   * Visually and functionally unlocks the tick button after the 5-second lock.
   *
   * @param {HTMLButtonElement} btn
   * @param {HTMLElement} countdown
   */
  function unlockTickButton(btn, countdown) {
    // Hide the countdown badge
    countdown.classList.add('remex-countdown--hidden');

    // Unlock the button
    btn.disabled = false;
    btn.classList.remove('locked');
    btn.classList.add('ready');
    btn.setAttribute('aria-label', 'Acknowledge reminder');
    btn.setAttribute('title', 'Acknowledge');

    // Small "pop" animation to draw attention to the now-active button
    btn.classList.add('remex-pop');
    setTimeout(() => btn.classList.remove('remex-pop'), 400);
  }

  /**
   * Returns the CSS string to be injected into the Shadow DOM.
   * Keeping CSS here (rather than in a <link>) makes the Shadow Root
   * completely self-contained and avoids CORS issues with the stylesheet.
   */
  function getBubbleCSS() {
    return `
      /* ── Bubble Card ──────────────────────────────────── */
      .remex-bubble {
        display: flex;
        align-items: center;
        gap: 16px;
        padding: 14px 16px;
        border-radius: 16px;
        background: rgba(15, 17, 23, 0.82);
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
        /* Slide-in from the right */
        animation: remex-slide-in 0.45s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
        /* The fade-out transition (applied via JS when user clicks tick) */
        transition: opacity 5s ease-in-out;
        will-change: opacity;
      }

      /* Slide-in keyframe */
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

      /* 5-second fade-out class toggled by JS */
      .remex-bubble.remex-fade-out {
        opacity: 0 !important;
      }

      /* ── Left Body ──────────────────────────────────── */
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

      /* ── Right Controls ─────────────────────────────── */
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

      /* Tick button — base */
      .remex-tick {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        border: 2px solid transparent;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: all 0.25s ease;
        outline: none;
        position: relative;
      }
      .remex-tick svg {
        width: 18px;
        height: 18px;
        transition: fill 0.25s ease;
      }

      /* ── Locked state (first 5 seconds) ─────────────── */
      .remex-tick.locked {
        background: rgba(139, 144, 168, 0.1);
        border-color: rgba(139, 144, 168, 0.2);
        cursor: not-allowed;
        pointer-events: none;
      }
      .remex-tick.locked svg {
        fill: rgba(139, 144, 168, 0.35);
      }

      /* ── Ready state (after 5 seconds) ──────────────── */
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
        transform: scale(0.96);
      }

      /* Confirmed / clicked state */
      .remex-tick.confirming {
        background: rgba(78, 204, 163, 0.3);
        box-shadow: none;
        cursor: default;
      }

      /* ── Pop micro-animation ────────────────────────── */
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
