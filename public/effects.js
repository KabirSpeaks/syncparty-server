// SyncParty animated reactions. Shared by the web room and the browser extension.
// Usage: SyncPartyFX.play(layerElement, emoji, senderName, xRatio0to1)
(function () {
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const T = (x, y, r = 0, s = 1) => `translate(${x}px,${y}px) translate(-50%,-50%) rotate(${r}deg) scale(${s})`;
  const MAX_NODES = 260; // keep the page smooth if people spam

  function node(layer, txt, size, css = '') {
    const s = document.createElement('span');
    s.textContent = txt;
    s.style.cssText = `position:absolute;left:0;top:0;font-size:${size}px;line-height:1;will-change:transform,opacity;pointer-events:none;user-select:none;filter:drop-shadow(0 3px 6px rgba(0,0,0,.45));${css}`;
    layer.appendChild(s);
    return s;
  }
  function anim(n, frames, opts) {
    const a = n.animate(frames, { fill: 'both', ...opts });
    a.onfinish = () => n.remove();
    return a;
  }
  function dims(layer) { const r = layer.getBoundingClientRect(); return { W: r.width || innerWidth, H: r.height || innerHeight }; }
  function tag(layer, x, y, who) {
    if (!who) return;
    const t = node(layer, who, 12, 'font-family:system-ui,sans-serif;font-weight:600;color:#fff;background:rgba(0,0,0,.65);padding:3px 8px;border-radius:9px;filter:none;white-space:nowrap');
    anim(t, [
      { transform: T(x, y), opacity: 0 }, { transform: T(x, y - 6), opacity: 1, offset: 0.1 },
      { transform: T(x, y - 20), opacity: 1, offset: 0.8 }, { transform: T(x, y - 30), opacity: 0 },
    ], { duration: 2600, easing: 'ease-out' });
  }

  // 🍿 Popcorn: bucket pops, then popcorn bursts out and rains down with gravity
  function popcorn(layer, who, xr) {
    const { W, H } = dims(layer);
    const ox = W * (0.2 + xr * 0.6), oy = H * 0.78;
    anim(node(layer, '🍿', 96), [
      { transform: T(ox, oy, 0, 0) }, { transform: T(ox, oy, -12, 1.55), offset: 0.12 },
      { transform: T(ox, oy, 10, 1.25), offset: 0.25 }, { transform: T(ox, oy, -6, 1.35), offset: 0.38 },
      { transform: T(ox, oy, 0, 1.3), offset: 0.7, opacity: 1 }, { transform: T(ox, oy + 50, 0, 0), opacity: 0 },
    ], { duration: 1700, easing: 'ease-out' });
    const g = H * 1.7;
    for (let i = 0; i < 48; i++) {
      const ang = rand(-165, -15) * Math.PI / 180, sp = rand(H * 0.6, H * 1.25);
      const vx = Math.cos(ang) * sp, vy = Math.sin(ang) * sp, dur = rand(1.6, 2.7), spin = rand(-540, 540);
      const frames = [];
      for (let k = 0; k <= 12; k++) {
        const t = (k / 12) * dur;
        frames.push({ transform: T(ox + vx * t, oy + vy * t + 0.5 * g * t * t, spin * k / 12, k === 0 ? 0.3 : 1), opacity: k > 10 ? 0 : 1 });
      }
      anim(node(layer, Math.random() < 0.88 ? '🍿' : '✨', rand(16, 38)), frames, { duration: dur * 1000, delay: 120 + rand(0, 260), easing: 'linear' });
    }
    tag(layer, ox, oy + 60, who);
  }

  // ❤️ Hearts: one big pulsing heart + a stream of hearts floating up
  function hearts(layer, who, xr) {
    const { W, H } = dims(layer);
    const cx = W * (0.25 + xr * 0.5), cy = H * 0.5;
    anim(node(layer, '❤️', 130), [
      { transform: T(cx, cy, 0, 0), opacity: 0 }, { transform: T(cx, cy, 0, 1.25), opacity: 1, offset: 0.15 },
      { transform: T(cx, cy, 0, 0.95), offset: 0.28 }, { transform: T(cx, cy, 0, 1.15), offset: 0.4 },
      { transform: T(cx, cy, 0, 1), offset: 0.55 }, { transform: T(cx, cy, 0, 1.1), offset: 0.68, opacity: 1 },
      { transform: T(cx, cy - 90, 0, 1.4), opacity: 0 },
    ], { duration: 2000, easing: 'ease-in-out' });
    for (let i = 0; i < 24; i++) {
      const x0 = cx + rand(-W * 0.22, W * 0.22), amp = rand(20, 60), dur = rand(2200, 3800), s = rand(0.6, 1.3);
      const frames = [];
      for (let k = 0; k <= 6; k++) frames.push({ transform: T(x0 + Math.sin(k * 1.3) * amp, H + 40 - (H * 1.05) * (k / 6), Math.sin(k) * 15, s), opacity: k === 6 ? 0 : 1 });
      anim(node(layer, pick(['❤️', '💖', '💕', '💗', '💘', '💓']), rand(22, 44)), frames, { duration: dur, delay: rand(0, 700), easing: 'ease-out' });
    }
    tag(layer, cx, cy + 90, who);
  }

  // 👍 Thumbs up: giant bouncy thumb with a sparkle ring
  function thumbs(layer, who, xr) {
    const { W, H } = dims(layer);
    const cx = W * (0.25 + xr * 0.5), cy = H * 0.5;
    anim(node(layer, '👍', 160), [
      { transform: T(cx, cy + 120, -35, 0) }, { transform: T(cx, cy, 12, 1.35), offset: 0.2 },
      { transform: T(cx, cy, -8, 0.95), offset: 0.33 }, { transform: T(cx, cy, 4, 1.08), offset: 0.45 },
      { transform: T(cx, cy, 0, 1), offset: 0.75, opacity: 1 }, { transform: T(cx, cy - 140, 0, 0.5), opacity: 0 },
    ], { duration: 2100, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2, r = rand(150, 240);
      anim(node(layer, i % 2 ? '✨' : '👍', rand(20, 32)), [
        { transform: T(cx, cy, 0, 0), opacity: 0 }, { transform: T(cx + Math.cos(a) * r * 0.7, cy + Math.sin(a) * r * 0.7, 90, 1.1), opacity: 1, offset: 0.5 },
        { transform: T(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 180, 0.6), opacity: 0 },
      ], { duration: 1100, delay: 320, easing: 'ease-out' });
    }
    tag(layer, cx, cy + 110, who);
  }

  // 😴 Sleep: sleepy face with Zzz floating up
  function sleep(layer, who, xr) {
    const { W, H } = dims(layer);
    const x = W * (0.15 + xr * 0.7), y = H * 0.72;
    anim(node(layer, '😴', 100), [
      { transform: T(x, y, 0, 0), opacity: 0 }, { transform: T(x, y, -8, 1.1), opacity: 1, offset: 0.12 },
      { transform: T(x, y, 6, 0.95), offset: 0.35 }, { transform: T(x, y, -6, 1.05), offset: 0.6 },
      { transform: T(x, y, 4, 1), offset: 0.85, opacity: 1 }, { transform: T(x, y + 30, 0, 0.6), opacity: 0 },
    ], { duration: 3600, easing: 'ease-in-out' });
    for (let i = 0; i < 7; i++) {
      const isZ = i % 2 === 0;
      const n = isZ ? node(layer, 'Z', 26 + i * 6, 'font-family:Georgia,serif;font-weight:900;color:#d7dcff;-webkit-text-stroke:1px #4a4f8a') : node(layer, '💤', 24 + i * 5);
      const dx = 60 + i * 18;
      anim(n, [
        { transform: T(x + 40, y - 40, -10, 0.3), opacity: 0 }, { transform: T(x + dx * 0.5, y - 120, 8, 0.9), opacity: 1, offset: 0.3 },
        { transform: T(x + dx * 0.8 + 20, y - 220, -8, 1.1), opacity: 1, offset: 0.65 }, { transform: T(x + dx + 40, y - 320, 10, 1.3), opacity: 0 },
      ], { duration: 2200, delay: i * 340, easing: 'ease-out' });
    }
    tag(layer, x, y + 70, who);
  }

  // 🥟 Momo: momos rain from the sky and bounce
  function momo(layer, who, xr) {
    const { W, H } = dims(layer);
    const cx = W * (0.15 + xr * 0.7);
    for (let i = 0; i < 28; i++) {
      const x = cx + rand(-W * 0.3, W * 0.3), dx = rand(-60, 60), floor = H - rand(30, 90), r0 = rand(-40, 40), size = rand(30, 58);
      anim(node(layer, Math.random() < 0.85 ? '🥟' : '🥢', size), [
        { transform: T(x, -70, r0), opacity: 1 },
        { transform: T(x, floor, r0 + 90), offset: 0.62, easing: 'ease-out' },
        { transform: T(x + dx * 0.6, floor - rand(70, 140), r0 + 160), offset: 0.76, easing: 'ease-in' },
        { transform: T(x + dx, floor, r0 + 220), offset: 0.88, easing: 'ease-out' },
        { transform: T(x + dx * 1.2, floor - 25, r0 + 240), offset: 0.94, opacity: 1 },
        { transform: T(x + dx * 1.3, floor, r0 + 250), opacity: 0 },
      ], { duration: rand(2000, 2800), delay: rand(0, 1300), easing: 'ease-in' });
    }
    const t = node(layer, 'momo time! 🥟', 30, 'font-family:system-ui,sans-serif;font-weight:900;color:#fff;-webkit-text-stroke:1px #000');
    anim(t, [{ transform: T(cx, H * 0.35, -6, 0), opacity: 0 }, { transform: T(cx, H * 0.35, 4, 1.2), opacity: 1, offset: 0.2 },
      { transform: T(cx, H * 0.35, 0, 1), opacity: 1, offset: 0.8 }, { transform: T(cx, H * 0.3, 0, 1), opacity: 0 }], { duration: 2400, easing: 'ease-out' });
    tag(layer, cx, H * 0.35 + 36, who);
  }

  // 🍣 Sushi: a conveyor belt of sushi slides across the screen
  function sushi(layer, who) {
    const { W, H } = dims(layer);
    const y = H * 0.74;
    const belt = document.createElement('div');
    belt.style.cssText = `position:absolute;left:0;top:${y + 30}px;width:100%;height:12px;border-radius:6px;pointer-events:none;
      background:repeating-linear-gradient(90deg,#3b3b46 0 22px,#5a5a68 22px 26px);box-shadow:0 4px 12px rgba(0,0,0,.5)`;
    layer.appendChild(belt);
    anim(belt, [{ opacity: 0, backgroundPosition: '0 0' }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.88 }, { opacity: 0, backgroundPosition: `${W}px 0` }], { duration: 4800, easing: 'linear' });
    const items = ['🍣', '🍱', '🍙', '🍤', '🍣', '🥢', '🍥', '🍣', '🍘', '🍣'];
    items.forEach((it, i) => {
      const frames = [];
      for (let k = 0; k <= 8; k++) frames.push({ transform: T(-80 + (W + 160) * (k / 8), y + (k % 2 ? -6 : 0), 0, 1) });
      anim(node(layer, it, 46), frames, { duration: 3400, delay: i * 260, easing: 'linear' });
    });
    tag(layer, W / 2, y + 62, who && who + ' served sushi');
  }

  // ☕ Chai: a cup rises up with swirling steam
  function chai(layer, who, xr) {
    const { W, H } = dims(layer);
    const x = W * (0.15 + xr * 0.7), y = H * 0.74;
    anim(node(layer, '☕', 92), [
      { transform: T(x, H + 70, 0, 0.8), opacity: 0 }, { transform: T(x, y, -4, 1.05), opacity: 1, offset: 0.15 },
      { transform: T(x, y, 3, 1), offset: 0.3 }, { transform: T(x, y, 0, 1), opacity: 1, offset: 0.85 }, { transform: T(x, y + 40, 0, 0.8), opacity: 0 },
    ], { duration: 4200, easing: 'ease-out' });
    for (let i = 0; i < 9; i++) {
      const w = document.createElement('div');
      w.style.cssText = 'position:absolute;left:0;top:0;width:22px;height:46px;border-radius:50%;background:rgba(255,255,255,.75);filter:blur(7px);pointer-events:none';
      layer.appendChild(w);
      const side = i % 2 ? 1 : -1, sx = x + side * rand(4, 16);
      anim(w, [
        { transform: T(sx, y - 40, 0, 0.4), opacity: 0 }, { transform: T(sx + side * 18, y - 100, side * 20, 0.9), opacity: 0.9, offset: 0.35 },
        { transform: T(sx - side * 16, y - 170, -side * 20, 1.2), opacity: 0.6, offset: 0.7 }, { transform: T(sx + side * 12, y - 240, 0, 1.5), opacity: 0 },
      ], { duration: 1900, delay: 500 + i * 330, easing: 'ease-out' });
    }
    const t = node(layer, 'chai break ☕', 24, 'font-family:system-ui,sans-serif;font-weight:800;color:#ffe2b8;-webkit-text-stroke:.6px #5a3510');
    anim(t, [{ transform: T(x, y - 120, 0, 0.6), opacity: 0 }, { transform: T(x, y - 130, 0, 1), opacity: 1, offset: 0.25 },
      { transform: T(x, y - 140, 0, 1), opacity: 1, offset: 0.8 }, { transform: T(x, y - 150, 0, 1), opacity: 0 }], { duration: 3600, delay: 300 });
    tag(layer, x, y + 64, who);
  }

  // Everything else: simple wobbling float-up
  function basic(layer, emoji, who, xr) {
    const { W, H } = dims(layer);
    const x = W * (0.08 + xr * 0.84), sway = rand(20, 40);
    const frames = [];
    for (let k = 0; k <= 6; k++) frames.push({ transform: T(x + Math.sin(k * 1.4) * sway, H + 30 - H * 0.8 * (k / 6), Math.sin(k * 1.4) * 10, k === 0 ? 0.6 : 1.1), opacity: k === 0 || k === 6 ? 0 : 1 });
    anim(node(layer, emoji, 48), frames, { duration: rand(2800, 3500), easing: 'ease-out' });
    for (let i = 0; i < 4; i++) {
      const f2 = frames.map((f, k) => ({ ...f, transform: T(x + rand(-50, 50) + Math.sin(k * 1.4) * sway, H + 30 - H * rand(0.5, 0.75) * (k / 6), 0, 0.6) }));
      anim(node(layer, emoji, 26), f2, { duration: rand(2400, 3200), delay: rand(100, 600), easing: 'ease-out' });
    }
    tag(layer, x, H * 0.85, who);
  }


  // ---- chibi stickers: pop in with a bounce, wobble, then float away ----
  const STICKERS = [['biryani', 'Kolkata biryani'], ['phuchka', 'Phuchka'], ['chai', 'Chai time'], ['beach', 'Beach day'], ['temple', 'Temple visit'], ['bus', 'Bus buddies'], ['train', 'Train journey'], ['classroom', 'Class time'], ['college', 'College days'], ['library', 'Library date'], ['rain', 'Rainy day'], ['kolkata', 'Howrah Bridge'], ['puja', 'Durga Puja'], ['snow', 'Winter walk']];
  function stickerPop(layer, id, who, xr) {
    const { W, H } = dims(layer);
    const size = Math.max(120, Math.min(230, W * 0.22)), x = W * (0.2 + xr * 0.6), y = H * 0.62;
    const img = document.createElement('img');
    img.src = (window.SyncPartyFX.stickerBase || '/stickers/') + id.replace(/[^a-z0-9]/gi, '') + '.png';
    img.style.cssText = `position:absolute;left:0;top:0;width:${size}px;height:${size}px;pointer-events:none;user-select:none;will-change:transform,opacity;filter:drop-shadow(0 6px 10px rgba(0,0,0,.5))`;
    layer.appendChild(img);
    anim(img, [
      { transform: T(x, y + 40, -10, 0), opacity: 0 }, { transform: T(x, y - 10, 6, 1.25), opacity: 1, offset: 0.14 },
      { transform: T(x, y, -4, 0.95), offset: 0.24 }, { transform: T(x, y, 3, 1.05), offset: 0.34 },
      { transform: T(x, y - 4, -2, 1), opacity: 1, offset: 0.8 }, { transform: T(x, y - 90, 0, 0.9), opacity: 0 },
    ], { duration: 3600, easing: 'ease-out' });
    tag(layer, x, y + size * 0.55, who);
  }
  // Sticker picker: appends a 🧸 button to `container`; click opens a grid; onPick(id) is called.
  function stickerPicker(container, onPick, align) {
    const wrap = document.createElement('span'); wrap.style.cssText = 'position:relative;display:inline-block';
    const btn = document.createElement('button'); btn.textContent = '🧸'; btn.title = 'Chibi stickers'; btn.className = 'fx';
    const panel = document.createElement('div');
    panel.style.cssText = `display:none;position:absolute;bottom:130%;${align === 'right' ? 'right:0' : 'left:50%;transform:translateX(-50%)'};width:292px;padding:8px;gap:6px;grid-template-columns:repeat(4,1fr);background:#14141cf2;border:1px solid #ffffff24;border-radius:14px;box-shadow:0 12px 32px #000a;z-index:10`;
    STICKERS.forEach(([id, name]) => {
      const b = document.createElement('button'); b.title = name; b.style.cssText = 'padding:2px;background:#ffffff0d;border-radius:10px;line-height:0';
      const im = document.createElement('img'); im.src = (window.SyncPartyFX.stickerBase || '/stickers/') + id + '.png'; im.style.cssText = 'width:100%;height:auto;pointer-events:none';
      b.appendChild(im); b.onclick = (e) => { e.stopPropagation(); onPick(id); panel.style.display = 'none'; };
      panel.appendChild(b);
    });
    btn.onclick = (e) => { e.stopPropagation(); panel.style.display = panel.style.display === 'grid' ? 'none' : 'grid'; };
    wrap.append(btn, panel); container.appendChild(wrap);
    document.addEventListener('click', () => (panel.style.display = 'none'));
  }

  const SPECIAL = { '🍿': popcorn, '❤️': hearts, '👍': thumbs, '😴': sleep, '🥟': momo, '🍣': sushi, '☕': chai };

  window.SyncPartyFX = {
    list: ['🍿', '😴', '❤️', '👍', '🥟', '🍣', '☕', '😂', '🔥', '😮', '👏', '🎉'],
    names: { '🍿': 'Popcorn burst', '😴': 'Sleepy', '❤️': 'Hearts', '👍': 'Thumbs up', '🥟': 'Momo rain', '🍣': 'Sushi train', '☕': 'Chai break' },
    stickerBase: '/stickers/', stickerPicker,
    play(layer, emoji, who, xr) {
      if (!layer || layer.childElementCount > MAX_NODES) return;
      xr = typeof xr === 'number' ? xr : Math.random();
      if (typeof emoji === 'string' && emoji.startsWith('st:')) { try { stickerPop(layer, emoji.slice(3), who, xr); } catch (e) { console.warn('fx', e); } return; }
      try { (SPECIAL[emoji] ? SPECIAL[emoji](layer, who, xr) : basic(layer, emoji, who, xr)); } catch (e) { console.warn('fx', e); }
    },
  };
})();
