/**
 * popup.js — Remex Schedule Editor
 * Handles UI for adding/removing schedule entries and persisting them
 * to chrome.storage.local. Loaded only when the popup is open.
 */

'use strict';

// ── DOM references ────────────────────────────────────────────
const scheduleList = document.getElementById('schedule-list');
const emptyState   = document.getElementById('empty-state');
const btnAdd       = document.getElementById('btn-add');
const btnSave      = document.getElementById('btn-save');
const toast        = document.getElementById('toast');

// ── State ─────────────────────────────────────────────────────
/** @type {Array<{time: string, label: string}>} */
let rows = [];

// ── Helpers ───────────────────────────────────────────────────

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
    });

    // Label input
    const labelInput = document.createElement('input');
    labelInput.type        = 'text';
    labelInput.className   = 'input-label';
    labelInput.value       = entry.label || '';
    labelInput.placeholder = 'e.g. MERN Stack Practice';
    labelInput.maxLength   = 60;
    labelInput.setAttribute('aria-label', `Label for entry ${index + 1}`);
    labelInput.addEventListener('input', (e) => {
      rows[index].label = e.target.value;
    });

    // Remove button
    const removeBtn = document.createElement('button');
    removeBtn.className  = 'btn-remove';
    removeBtn.title      = 'Remove this entry';
    removeBtn.setAttribute('aria-label', `Remove entry ${index + 1}`);
    removeBtn.innerHTML  = `
      <svg viewBox="0 0 24 24" fill="currentColor">
        <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>
      </svg>`;
    removeBtn.addEventListener('click', () => {
      rows.splice(index, 1);
      renderRows();
    });

    row.append(num, timeInput, labelInput, removeBtn);
    scheduleList.appendChild(row);
  });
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
