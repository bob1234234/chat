# Chat. Unified V12 prototype

A touch-friendly, screenshot-matched local prototype with installable PWA packaging. `Chat-V12-Standalone.html` is a one-file copy for direct opening; `index.html`, `app.css`, `app.js`, and `features.js` are the editable PWA source. `backup-before-full-spec/` preserves the earlier files.

## Run it

Serve this folder from a static HTTPS host (or localhost for development), then open `index.html`. On iPhone, open the HTTPS page in Safari, choose Share, then Add to Home Screen. The service worker caches the app shell for later visits. PNG app icons are included for PWA and iPhone Home Screen use.

## What works locally

- Assistant orb state animations, microphone-responsive waveform while listening when browser audio APIs are available, speech input, voice previews, local command replies, and saved searchable conversation history. General AI answers require a backend.
- Device list grouped by room, add, rename, remove, simulated connection state, individual light toggles, brightness and color controls, and camera sample previews.
- Multiple local timers with pause, resume, reset, cancel, progress rings and notifications; local profile editing and switching; voice preferences; searchable memory; notifications; custom commands; and scheduled routines while the app remains open.
- Support prompt, first-open demo greeting, animated incoming/outgoing message bubbles, typing dots after sends, local text/photo history, and cancellable simulated transfer countdown.

## Connection status

This package has no assistant AI, live support agent, smart-home account, or remote user account backend. Support, devices, and profiles are local demos. The agent transfer countdown is simulated and never contacts a real service. Browser-only routines and timers need the app open to run reliably in the foreground. Screen sharing uses the browser's local share picker and is not sent anywhere. Photos and saved settings remain in this browser's local storage.
