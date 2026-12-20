# AIXO v0.3

One page: `index.html`. No dependencies.

- **Space** wakes / sleeps. **Drag** to look around while awake (cursor hides during drag).
- **`** (backtick) shows / hides the studio panel: sliders, background, pause, reset, PNG, 8s WebM, export settings.
- `?studio` opens with the panel showing. `?ui=0` locks the panel off (for embeds).
- Background is transparent by default.

API: `AIXO.wake(bool)`, `AIXO.look(yaw, pitch)` in radians, `AIXO.studio(bool)`, `AIXO.background(css)`, `AIXO.pause(bool)`, `AIXO.reset()`.
Preset: set `window.AIXO_CONFIG = {...}` (any slider key, plus `background`) before the script runs.
