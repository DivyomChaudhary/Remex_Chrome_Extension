/**
 * popup.js — Remex Schedule Editor
 * Handles UI for adding/removing schedule entries and persisting them
 * to chrome.storage.local. Also drives the live "Now / Up Next" indicator.
 */

'use strict';

// ── DOM references ────────────────────────────────────────────
const scheduleList     = document.getElementById('schedule-list');
const emptyState       = document.getElementById('empty-state');
const btnAdd           = document.getElementById('btn-add');
const btnSave          = document.getElementById('btn-save');
const toast            = document.getElementById('toast');

// Now/Next panel
const currentTaskName  = document.getElementById('current-task-name');
const currentTaskTime  = document.getElementById('current-task-time');
const progressWrap     = document.getElementById('progress-wrap');
const progressFill     = document.getElementById('progress-fill');
const progressPct      = document.getElementById('progress-pct');
const progressStart    = document.getElementById('progress-start');
const progressEnd      = document.getElementById('progress-end');
const upNextRow        = document.getElementById('up-next-row');
const upNextName       = document.getElementById('up-next-name');
const upNextTime       = document.getElementById('up-next-time');

// ── State ─────────────────────────────────────────────────────
/** @type {Array<{time: string, label: string}>} */
let rows = [];
let nowNextTimer = null;

// ── Helpers ───────────────────────────────────────────────────

/**
 * Convert "HH:MM" string to total minutes from midnight.
 * @param {string} t  e.g. "14:30"
 * @returns {number}
 */
function toMinutes(t) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Format total minutes from midnight as "HH:MM".
 * @param {number} mins
 * @returns {string}
 */
function fromMinutes(mins) {
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Update the Now / Up Next panel based on the current time and saved schedule.
 * Called once on load and then every 10 seconds while popup is open.
 */
function updateNowNext() {
  // Use only valid, sorted entries
  const validRows = rows
    .filter(r => r.time && r.label && r.label.trim())
    .sort((a, b) => a.time.localeCompare(b.time));

  const now = new Date();
  const nowMins = now.getHours() * 60 + now.getMinutes();

  if (validRows.length === 0) {
    // No schedule — show idle state
    currentTaskName.textContent = 'No schedule set';
    currentTaskName.className = 'now-task-name idle';
    currentTaskTime.textContent = '';
    progressWrap.style.display = 'none';
    upNextRow.className = 'up-next empty';
    upNextName.textContent = 'Add entries below';
    upNextTime.textContent = '';
    return;
  }

  // Find the most recently passed task (current) and the next upcoming task
  let currentEntry = null;
  let nextEntry    = null;

  for (let i = 0; i < validRows.length; i++) {
    const entryMins = toMinutes(validRows[i].time);
    if (entryMins <= nowMins) {
      currentEntry = validRows[i];          // Keep updating — last one wins
    } else if (!nextEntry) {
      nextEntry = validRows[i];             // First future entry
      break;
    }
  }

  // ── Update "Now" section ─────────────────────────────────
  if (currentEntry) {
    currentTaskName.textContent = currentEntry.label;
    currentTaskName.className = 'now-task-name';
    currentTaskTime.textContent = `Started at ${currentEntry.time}`;
  } else {
    // Nothing started yet today — first task is still in the future
    currentTaskName.textContent = 'Free time';
    currentTaskName.className = 'now-task-name idle';
    currentTaskTime.textContent = 'No task started yet today';
  }

  // ── Update "Up Next" section ─────────────────────────────
  if (nextEntry) {
    upNextRow.className = 'up-next';
    upNextName.textContent = nextEntry.label;

    // Time remaining until next task
    const diff = toMinutes(nextEntry.time) - nowMins;
    if (diff <= 0) {
      upNextTime.textContent = 'Now';
    } else if (diff < 60) {
      upNextTime.textContent = `in ${diff}m`;
    } else {
      const h = Math.floor(diff / 60);
      const m = diff % 60;
      upNextTime.textContent = m > 0 ? `in ${h}h ${m}m` : `in ${h}h`;
    }
  } else {
    upNextRow.className = 'up-next empty';
    upNextName.textContent = 'No more tasks today';
    upNextTime.textContent = '';
  }

  // ── Progress bar: elapsed time between current and next ──
  if (currentEntry && nextEntry) {
    const startMins = toMinutes(currentEntry.time);
    const endMins   = toMinutes(nextEntry.time);
    const span      = endMins - startMins;
    const elapsed   = nowMins - startMins;
    const pct       = Math.min(100, Math.max(0, Math.round((elapsed / span) * 100)));

    progressWrap.style.display = 'block';
    progressFill.style.width   = pct + '%';
    progressPct.textContent    = pct + '%';
    progressStart.textContent  = currentEntry.time;
    progressEnd.textContent    = nextEntry.time;
  } else {
    progressWrap.style.display = 'none';
  }
}

/**
 * Rebuild the visible row list from the `rows` array.
 * Called after any mutation (add / remove / load).
 */
function renderRows() {
  scheduleList.innerHTML = '';
  emptyState.style.display = rows.length === 0 ? 'block' : 'none';

  rows.forEach((entry, index) => {
    const row = document.createElement('div');
    row.className = 'schedule-row';
    row.dataset.index = index;

    // Row number badge
    const num = document.createElement('span');
    num.className = 'row-number';
    num.textContent = index + 1;

    // Time input
    const timeInput = document.createElement('input');
    timeInput.type        = 'time';
    timeInput.className   = 'input-time';
    timeInput.value       = entry.time || '';
    timeInput.title       = 'Time (24-hour format)';
    timeInput.setAttribute('aria-label', `Time for entry ${index + 1}`);
    timeInput.addEventListener('change', (e) => {
      rows[index].time = e.target.value;
      updateNowNext();
    });

    // Label input
    const labelInput = document.createElement('input');
    labelInput.type        = 'text';
    labelInput.className   = 'input-label';
    labelInput.value       = entry.label || '';
    labelInput.placeholder = 'e.g. MERN Practice';
    labelInput.maxLength   = 60;
    labelInput.setAttribute('aria-label', `Label for entry ${index + 1}`);
    labelInput.addEventListener('input', (e) => {
      rows[index].label = e.target.value;
    });

    // Remove button — using explicit fill on svg path for maximum visibility
    const removeBtn = document.createElement('button');
    removeBtn.className  = 'btn-remove';
    removeBtn.title      = 'Remove this entry';
    removeBtn.setAttribute('aria-label', `Remove entry ${index + 1}`);
    removeBtn.innerHTML  = `
      <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
        <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59
                 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
              fill="currentColor"/>
      </svg>`;
    removeBtn.addEventListener('click', () => {
      rows.splice(index, 1);
      renderRows();
      updateNowNext();
    });

    row.append(num, timeInput, labelInput, removeBtn);
    scheduleList.appendChild(row);
  });

  // Refresh the live indicator whenever rows change
  updateNowNext();
}

/**
 * Add a blank row and scroll the list to the bottom.
 */
function addRow() {
  rows.push({ time: '', label: '' });
  renderRows();
  // Scroll to the newest row
  scheduleList.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  // Auto-focus the time field of the new row
  const newTimeInput = scheduleList.lastElementChild?.querySelector('.input-time');
  newTimeInput?.focus();
}

/**
 * Validate, sort, and persist the current rows to chrome.storage.local.
 * Re-registers alarms in the background service worker afterwards.
 */
function saveSchedule() {
  // Filter out incomplete rows
  const validRows = rows
    .filter(r => r.time && r.label.trim())
    .map(r => ({ time: r.time, label: r.label.trim() }));

  // Sort entries chronologically so the alarm list is predictable
  validRows.sort((a, b) => a.time.localeCompare(b.time));

  chrome.storage.local.set({ schedule: validRows }, () => {
    if (chrome.runtime.lastError) {
      console.error('[Remex] Save error:', chrome.runtime.lastError.message);
      return;
    }

    // Ask the background worker to refresh its alarm registrations
    chrome.runtime.sendMessage({ type: 'SCHEDULE_UPDATED' }, (response) => {
      if (chrome.runtime.lastError) {
        // Background may be inactive (cold start); it will re-read on next alarm tick
        console.warn('[Remex] Background response skipped:', chrome.runtime.lastError.message);
      }
    });

    // Update the in-memory rows to match the saved (sorted, filtered) version
    rows = validRows;
    renderRows();

    showToast();
  });
}

/**
 * Show a brief success toast at the bottom of the popup.
 */
function showToast() {
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2500);
}

/**
 * Load previously saved schedule from storage on popup open.
 */
function loadSavedSchedule() {
  chrome.storage.local.get('schedule', ({ schedule }) => {
    if (Array.isArray(schedule) && schedule.length > 0) {
      rows = schedule;
    } else {
      // Default: one blank row so the UI never looks completely empty
      rows = [{ time: '', label: '' }];
    }
    renderRows();
  });
}

// ── Event Listeners ───────────────────────────────────────────
btnAdd.addEventListener('click', addRow);
btnSave.addEventListener('click', saveSchedule);

// Allow Ctrl+S / Cmd+S inside the popup to save
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    saveSchedule();
  }
});

// ── Init ──────────────────────────────────────────────────────
loadSavedSchedule();

// Refresh the Now/Next panel every 10 seconds while popup is open
nowNextTimer = setInterval(updateNowNext, 10_000);

// Clean up interval if popup is closed (good practice)
window.addEventListener('unload', () => {
  if (nowNextTimer) clearInterval(nowNextTimer);
});
