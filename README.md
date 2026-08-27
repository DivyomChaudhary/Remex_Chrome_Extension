# Remex – Daily Schedule Reminder

> A gentle, non-intrusive Chrome extension that floats a reminder bubble on your screen when each time block of your day arrives.

![Remex](https://divyom-github-assets.s3.ap-south-1.amazonaws.com/remex.png)

---

## Features

### 🕐 Now & Up-Next Panel
The popup shows what you should be doing **right now** alongside the **next upcoming task** — so you always have context at a glance without opening a calendar.

### 📊 Live Progress Bar
While a time block is active, a gradient progress bar shows how far through it you are, complete with start time, elapsed percentage, and end time labels — updated every minute.

### ✏️ Editable Schedule Builder
Add as many time blocks as you need. Each entry has a **time picker** and a **label field**. Rows animate in on add and can be removed individually. The full schedule is saved to `chrome.storage.local` and persists across browser restarts.

### 🔔 Floating Reminder Bubble
When a scheduled time arrives, a glassmorphic **bubble card** slides in from the bottom-right corner of whatever page you're on. It shows the task name with a "Time for" header and plays a brief two-tone chime.

### ⏱️ 5-Second Acknowledge Lock
The dismiss button is intentionally locked for **5 seconds** with a live countdown — preventing accidental instant-dismissal of reminders you have not actually read.

### 🔇 Synthesised Audio Chime
A soft **"ting-ting"** alert (A5 + C6 sine tones) is played via the Web Audio API — no audio files, no permissions, no network requests required.

### 🔁 Per-Day Deduplication
Each reminder fires **at most once per time slot per day**. Saving an updated schedule resets this cache so rescheduled entries can fire again immediately.

### 🛡️ Shadow DOM Isolation
The reminder bubble is injected inside a **closed Shadow DOM** — your page's styles cannot bleed in, and the bubble's styles cannot leak out.

### ⚡ Manifest V3 / Service Worker
Built on the latest Chrome extension platform. The background service worker registers a 1-minute repeating alarm, survives browser restarts, and gracefully handles restricted pages (chrome://, about:, etc.).

---

## Installation (Developer Mode)

1. Clone or download this repository.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select this folder.

---

## Usage

1. Click the **Remex icon** in the toolbar.
2. Add time blocks with the **Add** button (set a time + label for each).
3. Click **Save Schedule**.
4. That is it — reminders will appear automatically at each scheduled time.

---

## Project Structure

```
remex/
├── manifest.json      # Extension manifest (MV3)
├── background.js      # Service worker — alarm scheduling & deduplication
├── content.js         # Reminder bubble injection & chime playback
├── popup.html         # Extension popup UI
├── popup.js           # Popup logic — schedule editor & Now/Next panel
├── styles.css         # Minimal base styles injected into pages
├── make_icons.py      # Helper script to generate PNG icons
└── icons/             # Extension icons (16 / 48 / 128 px)
```

---

## License

MIT — see [LICENSE](LICENSE).
