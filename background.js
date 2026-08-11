/**
 * background.js — Remex Service Worker
 *
 * Responsibilities:
 *   1. Read the saved schedule from chrome.storage.local.
 *   2. Register a repeating chrome.alarm that fires once every minute.
 *   3. On each alarm tick, compare the current HH:MM against all schedule
 *      entries and, on a match, send a message to the content script of
 *      the currently active tab.
 *   4. Re-register alarms when the popup saves a new schedule.
 *
 * Edge-cases handled:
 *   - Tab change while alert is active: the content script already received
 *     its message and manages its own DOM, so tab switches do not break it.
 *   - Multiple matches at the same minute: all matching entries fire.
 *   - No active tab / tab is a chrome:// page: silently skipped.
 */

'use strict';

// ── Constants ─────────────────────────────────────────────────
const ALARM_NAME     = 'remex-tick';       // Unique name for our periodic alarm
const ALARM_PERIOD   = 1;                   // Fire every 1 minute (minimum allowed)
const FIRED_KEY      = 'remex_fired_today'; // Storage key for deduplication

// ── Alarm Registration ────────────────────────────────────────

/**
 * Create (or ensure) the periodic 1-minute alarm.
 * chrome.alarms.create is idempotent when given the same name — it simply
 * updates the existing alarm, so calling this on every install/startup is safe.
 */
function registerAlarm() {
  chrome.alarms.create(ALARM_NAME, {
    delayInMinutes: 1,        // First fire in 1 minute
    periodInMinutes: ALARM_PERIOD
  });
  console.log('[Remex] Alarm registered — checking every', ALARM_PERIOD, 'min.');
}

// Register alarm when the service worker first installs or updates
chrome.runtime.onInstalled.addListener(() => {
  registerAlarm();
  // Clear any stale deduplication records from a previous session
  chrome.storage.local.remove(FIRED_KEY);
});

// Re-register alarm on service-worker startup (e.g. after browser restart)
chrome.runtime.onStartup.addListener(() => {
  registerAlarm();
  chrome.storage.local.remove(FIRED_KEY);
});

// ── Alarm Handler ─────────────────────────────────────────────

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return; // Ignore unrelated alarms

  // Get current HH:MM in the user's local timezone
  const now        = new Date();
  const currentHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  // Load schedule and the set of already-fired entries for today
  const { schedule, [FIRED_KEY]: firedToday = {} } = await chrome.storage.local.get([
    'schedule',
    FIRED_KEY
  ]);

  if (!Array.isArray(schedule) || schedule.length === 0) return;

  // Build today's date string to namespace the deduplication record
  const todayKey = now.toISOString().slice(0, 10); // e.g. "2025-08-11"

  // Initialize today's record if it doesn't exist, or if it's for a past day
  const todayFired = (firedToday && firedToday.date === todayKey)
    ? firedToday.fired          // e.g. { "09:00": true, "14:00": true }
    : {};

  let anyNewFire = false;

  for (const entry of schedule) {
    if (entry.time !== currentHHMM) continue;          // Not the right time
    if (todayFired[entry.time]) continue;              // Already fired today

    // ── Fire the alert ──────────────────────────────────────
    await triggerAlert(entry.label);
    todayFired[entry.time] = true;
    anyNewFire = true;

    console.log(`[Remex] Alert fired for "${entry.label}" at ${entry.time}`);
  }

  // Persist updated deduplication record if anything changed
  if (anyNewFire) {
    await chrome.storage.local.set({
      [FIRED_KEY]: { date: todayKey, fired: todayFired }
    });
  }
});

// ── Trigger Alert on Active Tab ───────────────────────────────

/**
 * Finds the currently active, visible tab and sends a SHOW_REMINDER message
 * to its content script.
 *
 * Falls back gracefully if:
 *   - No active tab is found
 *   - The active tab is a chrome://, about:, or extension page (no content script)
 *
 * @param {string} label  The human-readable schedule label to display
 */
async function triggerAlert(label) {
  let tabs;
  try {
    // Query for the focused window's active tab
    tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch (err) {
    console.warn('[Remex] Could not query tabs:', err.message);
    return;
  }

  if (!tabs || tabs.length === 0) {
    console.warn('[Remex] No active tab found — alert skipped.');
    return;
  }

  const tab = tabs[0];

  // Content scripts cannot be injected into browser-internal pages
  if (!tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://') || tab.url.startsWith('about:')) {
    console.warn('[Remex] Active tab is a restricted page — alert skipped.');
    return;
  }

  // Send message to the content script already loaded in that tab
  try {
    await chrome.tabs.sendMessage(tab.id, {
      type: 'SHOW_REMINDER',
      label: label
    });
  } catch (err) {
    // This can happen if the content script hasn't loaded yet (e.g. fresh tab).
    // In that case, we use scripting.executeScript to inject on-demand.
    console.warn('[Remex] sendMessage failed — attempting scripting fallback:', err.message);
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files:  ['content.js']
      });
      // Give the script a moment to initialize before sending
      await sleep(200);
      await chrome.tabs.sendMessage(tab.id, {
        type: 'SHOW_REMINDER',
        label: label
      });
    } catch (innerErr) {
      console.warn('[Remex] Scripting fallback also failed:', innerErr.message);
    }
  }
}

// ── Message Handler ───────────────────────────────────────────

/**
 * Listen for messages from the popup.
 * When the user saves a new schedule, we receive SCHEDULE_UPDATED so we
 * can clear today's deduplication cache (allowing reschedule mid-day).
 */
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'SCHEDULE_UPDATED') {
    // Clear today's fired-record so re-saved schedules can fire today
    chrome.storage.local.remove(FIRED_KEY, () => {
      console.log('[Remex] Schedule updated — deduplication cache cleared.');
      sendResponse({ ok: true });
    });
    return true; // Keep message channel open for async response
  }
});

// ── Utility ───────────────────────────────────────────────────

/** Simple promise-based sleep. */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
