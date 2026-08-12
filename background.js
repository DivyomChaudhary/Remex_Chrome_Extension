/**
 * background.js — Remex Service Worker
 *
 * Responsibilities:
 *   1. Read the saved schedule from chrome.storage.local.
 *   2. Register a repeating chrome.alarm that fires once every minute.
 *   3. On each alarm tick, compare the current HH:MM against all schedule
 *      entries and, on a match, send a SHOW_REMINDER message to the content
 *      script of the currently active tab.
 *   4. Re-register alarms and clear the deduplication cache whenever the
 *      popup saves a new schedule.
 *
 * Security / Chrome Web Store review notes:
 *   - No eval(), new Function(), or dynamic remote-script loading is used.
 *   - All chrome.storage data is type-checked before use.
 *   - Messages sent to content scripts contain only a string label (no HTML).
 *   - Incoming messages from the popup are validated against an explicit
 *     allowlist before any action is taken.
 *   - console.warn / console.log are used for diagnostics only; they do not
 *     expose user data.
 *
 * Edge-cases handled:
 *   - Tab changes while an alert is active: the content script received its
 *     message and manages its own DOM, so tab switches do not affect it.
 *   - Multiple schedule entries at the same minute: all matching entries fire.
 *   - No active tab, or active tab is a restricted page: silently skipped.
 *   - Service-worker restart between alarm fires: alarm is re-registered on
 *     onStartup, and storage is re-read on every alarm tick.
 */

'use strict';

// ── Constants ─────────────────────────────────────────────────
/** Unique name for our periodic alarm. */
const ALARM_NAME   = 'remex-tick';
/** Alarm period in minutes (1 is the minimum Chrome allows). */
const ALARM_PERIOD = 1;
/** chrome.storage.local key for today's deduplication record. */
const FIRED_KEY    = 'remex_fired_today';

// ── Alarm Registration ────────────────────────────────────────

/**
 * Creates (or resets) the periodic 1-minute alarm.
 * chrome.alarms.create is safe to call multiple times with the same name —
 * it replaces the existing alarm rather than duplicating it.
 */
function registerAlarm() {
  chrome.alarms.create(ALARM_NAME, {
    delayInMinutes:  1,
    periodInMinutes: ALARM_PERIOD
  });
  console.log('[Remex] Alarm registered — checking every', ALARM_PERIOD, 'min.');
}

// Register on first install / extension update
chrome.runtime.onInstalled.addListener(() => {
  registerAlarm();
  chrome.storage.local.remove(FIRED_KEY);
});

// Re-register after browser restart (service workers do not persist across restarts)
chrome.runtime.onStartup.addListener(() => {
  registerAlarm();
  chrome.storage.local.remove(FIRED_KEY);
});

// ── Alarm Handler ─────────────────────────────────────────────

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;

  // Current local time as HH:MM
  const now         = new Date();
  const currentHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  // Read schedule and today's fired-record atomically
  let stored;
  try {
    stored = await chrome.storage.local.get(['schedule', FIRED_KEY]);
  } catch (err) {
    console.warn('[Remex] Storage read error:', err.message);
    return;
  }

  const schedule  = stored.schedule;
  const firedData = stored[FIRED_KEY];

  // Validate schedule data — must be a non-empty array
  if (!Array.isArray(schedule) || schedule.length === 0) return;

  // Build today's date string for namespacing deduplication records
  const todayKey  = now.toISOString().slice(0, 10); // "YYYY-MM-DD"
  const todayFired = (firedData && firedData.date === todayKey)
    ? firedData.fired   // { "09:00": true, "14:00": true }
    : {};

  let anyFired = false;

  for (const entry of schedule) {
    // Guard: entry must have a time string and a non-empty label
    if (
      typeof entry.time  !== 'string' ||
      typeof entry.label !== 'string' ||
      entry.label.trim() === ''
    ) continue;

    if (entry.time !== currentHHMM) continue; // Not the right minute
    if (todayFired[entry.time])     continue; // Already fired this slot today

    await triggerAlert(entry.label.trim());
    todayFired[entry.time] = true;
    anyFired = true;

    console.log(`[Remex] Reminder fired for "${entry.label}" at ${entry.time}`);
  }

  // Persist the updated deduplication record
  if (anyFired) {
    try {
      await chrome.storage.local.set({
        [FIRED_KEY]: { date: todayKey, fired: todayFired }
      });
    } catch (err) {
      console.warn('[Remex] Storage write error:', err.message);
    }
  }
});

// ── Trigger Alert on Active Tab ───────────────────────────────

/**
 * Sends a SHOW_REMINDER message to the content script of the active tab.
 *
 * Gracefully skips if:
 *   - No active tab is found
 *   - The tab is a restricted page (chrome://, about:, chrome-extension://)
 *   - The content script is not yet ready (falls back to scripting.executeScript)
 *
 * @param {string} label  The already-validated, trimmed schedule label
 */
async function triggerAlert(label) {
  let tabs;
  try {
    tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch (err) {
    console.warn('[Remex] Could not query tabs:', err.message);
    return;
  }

  if (!Array.isArray(tabs) || tabs.length === 0) {
    console.warn('[Remex] No active tab found — reminder skipped.');
    return;
  }

  const tab = tabs[0];

  // Bail out for restricted URLs where content scripts cannot run
  if (
    !tab.url ||
    tab.url.startsWith('chrome://') ||
    tab.url.startsWith('chrome-extension://') ||
    tab.url.startsWith('about:') ||
    tab.url.startsWith('edge://')
  ) {
    console.warn('[Remex] Active tab is a restricted page — reminder skipped.');
    return;
  }

  const message = { type: 'SHOW_REMINDER', label };

  try {
    // Happy path: content script already loaded and listening
    await chrome.tabs.sendMessage(tab.id, message);
  } catch (_err) {
    // Fallback: content script may not have loaded yet (e.g. freshly opened tab).
    // Inject it on-demand, wait for it to initialise, then send the message.
    console.warn('[Remex] Content script not ready — injecting on demand.');
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files:  ['content.js']
      });
      await sleep(250); // Allow the injected script to register its listener
      await chrome.tabs.sendMessage(tab.id, message);
    } catch (innerErr) {
      console.warn('[Remex] On-demand injection also failed:', innerErr.message);
    }
  }
}

// ── Popup Message Handler ──────────────────────────────────────

/**
 * Listens for messages from popup.js.
 *
 * Only the 'SCHEDULE_UPDATED' message type is acted upon.
 * All other message types are ignored silently.
 *
 * When the user saves a new schedule via the popup, we clear today's
 * deduplication record so rescheduled entries can fire on the same day.
 */
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  // Strict type check — only handle known, expected messages
  if (!message || message.type !== 'SCHEDULE_UPDATED') {
    return; // Do not call sendResponse for unrecognised messages
  }

  chrome.storage.local.remove(FIRED_KEY, () => {
    if (chrome.runtime.lastError) {
      console.warn('[Remex] Failed to clear fired cache:', chrome.runtime.lastError.message);
    } else {
      console.log('[Remex] Schedule updated — deduplication cache cleared.');
    }
    sendResponse({ ok: true });
  });

  return true; // Signal async response
});

// ── Utilities ─────────────────────────────────────────────────

/** Promise-based delay. Used only for the scripting-injection fallback. */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
