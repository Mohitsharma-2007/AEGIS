---
name: screen-explain-3d
description: Explain any annotated screen region with an inline sketchy 2D or interactive Three.js 3D model and Raycaster follow-up zoom.
---
1. Receive full display + annotated crop region.
2. Check SQLite 3D Asset Library (`load_cached_3d_asset`).
3. Render inline inside the overlay region (no popup).
4. Highlight clicked parts and offer zoom-in follow-up chips.