# In-call Shell Unify — Design

Date: 2026-12-06  
Status: approved (pending user review of this file)  
Scope: embedded web widget (`phone-widget` + CSS); sync Electron `phone-ui.css`; rebuild `lib/vphone.min.js`  
Supersedes (layout/chrome only): parts of `2026-12-06-incall-tab-shell-design.md` — device scope, Conference hide, and flip removal remain in force.

## Problem

1. Audio in-call still uses a **phone panel / card** that parks controls mid-screen; video already pins the bar to the bottom.
2. Divergent DOM/CSS for audio vs video bloats the build and causes drift.
3. Panel chrome wastes space: ✕ closes, numpad title 「Bàn phím」, transfer title row.
4. Devices tab lists every device as buttons — too tall for the widget.

## Goals

- **One shared in-call shell DOM** for audio and video (Approach 1).
- **Unified light-gray shell background**; video media overlays use light gray gradients (not black); peer/timer/meters use **dark text** on both.
- Audio: remove wrapping phone panel; control bar always at the bottom like video.
- Fixed control order: `numpad` → `camera?` → `mute` → `hold` → `transfer?` → `device settings` → `hangup`.
- Panel toggle: press once open, press again close — **no ✕** on numpad / transfer / devices.
- Numpad: no title header; DTMF display + keypad only.
- Transfer: no title; input + transfer action (+ status when transferring).
- Devices: compact panel above the bar with native `<select>` per kind (Mic, Speaker, Camera on video only); still `switchDevice(..., { persist: false })`.

## Non-goals

- Changing SIP / hold / mute / cam-off `replaceTrack(null)` semantics.
- Re-enabling Conference or camera flip in the widget.
- Persisting in-call device picks into Settings.
- Redesigning dialpad / idle / contacts.
- Custom-styled dropdowns (native `<select>` only).

## Layout

```
┌─────────────────────────────────────┐
│  Peer + timer + meters              │  dark text on light-gray shell
├─────────────────────────────────────┤
│  Tab panel (0 or 1 at a time)       │  numpad | devices | transfer
├─────────────────────────────────────┤
│  Control bar (bottom)               │
│  [numpad][cam?][mute][hold][xfer?][dev][hangup]
└─────────────────────────────────────┘
```

- Video: remote + local PiP remain full-bleed behind the shell chrome; top/bottom gradients are **light gray**, not black.
- Audio: same shell structure — no `vphoneInCallPanel` white card wrapping the bar.
- Exactly one tab open, or none. Same tab button again closes. Opening another tab replaces the current one.

## Control bar

| Control | Audio | Video | Notes |
|--------|:-----:|:-----:|-------|
| Numpad | ✓ | ✓ | Toggles `numpad` tab |
| Cam on/off | — | ✓ | Existing attach/detach |
| Mute / Unmute | ✓ | ✓ | Paired show/hide buttons |
| Hold / Resume | ✓ | ✓ | Paired show/hide buttons |
| Transfer / Cancel | ✓* | ✓* | Toggles `transfer` tab; cancel pair when mid-transfer |
| Device settings | ✓ | ✓ | Toggles `devices` tab |
| Hangup | ✓ | ✓ | |

\* Only if `EnableTransfer`; omit slot otherwise. Conference and flip stay absent.

## Tabs

| Tab | Content |
|-----|---------|
| `numpad` | DTMF input + grid; **no** header / ✕ |
| `devices` | Labels + `<select>` for `audioinput`, `audiooutput`, and `videoinput` (video calls only); **no** header / ✕ |
| `transfer` | Search input + blind-transfer button (+ status); **no** title / ✕ |

Device changes remain **call-scoped** (`persist: false` / `callDeviceIds`).

## Visual / CSS

- Shared classes: `vphoneInCallShell`, `vphoneInCallShellTop`, `vphoneInCallTabHost`, `vphoneInCallControlBar`, `vphoneVideoCtrlBtn` (and tab panel classes).
- One light-gray shell background for audio and video chrome.
- Drop active-call-only rules that depend on `vphoneInCallPanel` once that wrapper is gone.
- Sync `src/ui/styles/phone-ui.css` → `desktop/electron/renderer/phone-ui.css` (same pattern as today).

## Testing

- Audio active HTML: no phone-panel wrapper; control bar present; button order matches matrix.
- No ✕ / numpad title / transfer title in in-call tab markup.
- Devices body uses `<select data-device-kind=…>`; in-call switch still asserts `persist: false`.
- Video gradients / peer text: no black overlay dependency for shell chrome; dark text on shell top.
- Rebuild `lib/vphone.min.js`; existing cam-off / Conference-hidden tests still pass.

## Implementation notes

- Primary: `src/ui/phone-widget.js` (`#incallControlBarHtml`, `#incallTabPanelsHtml`, `#renderActiveCall`, `#renderActiveVideoCall`, `#fillInCallDevicesPanel`), `src/ui/styles/phone-ui.css`, Electron CSS copy, `lib/test/phone-behavior.test.cjs` (and related UI tests).
- Reorder control bar HTML to match the matrix (numpad before mute).
- Remove close-button handlers that only existed for ✕ if unused after markup change.
