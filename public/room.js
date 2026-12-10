// SyncParty web room: synced player, mesh video call with draggable bubbles, screen share,
// chat, animated emoji, focus/fullscreen mode and separate call/movie volume.
(() => {
  const $ = (id) => document.getElementById(id);
  const ROOM = location.pathname.split('/').pop();
  const Q = new URLSearchParams(location.search);
  const EMBED = Q.has('embed');
  const AVATARS = ['🍿', '😎', '🐱', '🐶', '🦊', '🐼', '🐸', '🦄', '👻', '🤖', '👽', '🐵', '🐯', '🐨', '🌸', '⭐'];
  const SIZES = [90, 130, 180];
  const QUALITY = [ // screen-share levels: lower = less Cloudflare relay data
    { label: 'HD', bps: 10000000, h: 1080, gbh: '≈3.5 GB/hour' },
    { label: 'SD', bps: 3000000, h: 720, gbh: '≈1.3 GB/hour' },
    { label: 'Saver', bps: 1200000, h: 480, gbh: '≈0.5 GB/hour' },
  ];
  const FX = window.SyncPartyFX;
  const store = { get: (k, d) => { try { const v = localStorage.getItem('sp_' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
                  set: (k, v) => { try { localStorage.setItem('sp_' + k, JSON.stringify(v)); } catch {} } };

  let me = null, hostId = null, hostOnly = false, ws = null, iceServers = [];
  let usersById = new Map();
  let profile = { name: Q.get('name') || store.get('name', ''), avatar: Q.get('avatar') || store.get('avatar', '🍿') };
  let movieVol = store.get('movieVol', 100), callVol = store.get('callVol', 100);
  let bubIdx = store.get('bub', 1);
  let qIdx = store.get('quality', 0);

  if (EMBED) {
    document.documentElement.classList.add('embed'); document.body.classList.add('embed');
    $('embedWrap').hidden = false; $('embedWrap').prepend($('tiles'));
    if (window.parent !== window) $('eVolWrap').hidden = true; // parent page has its own slider
  }

  // ---------------- utils ----------------
  const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  let serverOffset = 0;
  const serverNow = () => Date.now() + serverOffset;
  function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 2200); }
  function send(msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }

  // ---------------- profile ----------------
  function askProfile() {
    return new Promise((resolve) => {
      if (profile.name) return resolve();
      $('profileModal').hidden = false;
      const pick = $('avatarPick');
      AVATARS.forEach((a) => {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = a;
        if (a === profile.avatar) b.classList.add('sel');
        b.onclick = () => { profile.avatar = a; pick.querySelectorAll('button').forEach((x) => x.classList.toggle('sel', x === b)); };
        pick.appendChild(b);
      });
      $('nameInput').focus();
      $('profileForm').onsubmit = (e) => {
        e.preventDefault();
        profile.name = $('nameInput').value.trim().slice(0, 24) || 'Guest';
        store.set('name', profile.name); store.set('avatar', profile.avatar);
        $('profileModal').hidden = true; resolve();
      };
    });
  }

  // ---------------- websocket ----------------
  function connect() {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
    ws.onopen = () => {
      if (resume) send({ t: 'resume', id: resume.id, secret: resume.secret });
      else send({ t: 'join', room: ROOM, name: profile.name, avatar: profile.avatar, callOnly: EMBED, owner: Q.get('owner') });
      clearInterval(connect.ping); connect.ping = setInterval(() => send({ t: 'ping' }), 20000);
    };
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.now) serverOffset = m.now - Date.now(); handle(m); };
    ws.onclose = () => {
      clearInterval(connect.ping);
      if (!downSince) { downSince = Date.now(); sysMsg('Internet hiccup — reconnecting… (the call keeps going)'); }
      // Media flows directly/through the relay, so a short signalling drop doesn't end the call.
      if (Date.now() - downSince > 25000 && inCall) { teardownCall(true); resume = null; }
      setTimeout(connect, Math.min(5000, 1000 + (Date.now() - downSince) / 10));
    };
  }
  let resume = null, downSince = 0;

  function handle(m) {
    switch (m.t) {
      case 'joined':
        if (downSince) sysMsg('Reconnected ✓');
        downSince = 0;
        resume = m.resume ? { id: m.you, secret: m.resume } : null;
        if (m.resumed) { // same session restored: keep the call, player and chat as they are
          hostId = m.hostId; hostOnly = m.hostOnly; iceServers = m.iceServers || iceServers;
          setUsers(m.users); screens.clear(); (m.screens || []).forEach((s) => screens.set(s.from, s.streamId));
          if (!EMBED && m.kind === 'web') applyState(m.state);
          break;
        }
        me = m.you; hostId = m.hostId; hostOnly = m.hostOnly; iceServers = m.iceServers || iceServers;
        $('roomName').textContent = 'Room ' + m.room;
        $('messages').innerHTML = '';
        m.history.forEach(renderMsg);
        setUsers(m.users);
        screens.clear(); (m.screens || []).forEach((s) => screens.set(s.from, s.streamId));
        if (!EMBED) { if (m.kind === 'web') loadMedia(m.url, m.state); else showExtNotice(); }
        if ((EMBED && Q.has('auto')) || callWanted) joinCall();
        break;
      case 'users': hostId = m.hostId; setUsers(m.users); break;
      case 'system': case 'chat': renderMsg(m); break;
      case 'typing': showTyping(m.user); break;
      case 'react': if (!EMBED) FX.play($('floaters'), m.emoji, m.user && m.user.name, m.x); break;
      case 'state': if (m.rejected) toast('Only the host can control playback'); applyState(m); break;
      case 'media': loadMedia(m.url, m.state); break;
      case 'hostOnly': hostOnly = m.on; $('hostOnly').checked = m.on; break;
      case 'error':
        if (m.code === 'no_resume') { resume = null; if (inCall) teardownCall(true); send({ t: 'join', room: ROOM, name: profile.name, avatar: profile.avatar, callOnly: EMBED, owner: Q.get('owner') }); break; }
        if (m.code === 'no_room') { document.body.innerHTML = '<p style="padding:40px;text-align:center">This room has closed. <a style="color:#a990ff" href="/new">Create a new one</a></p>'; ws.onclose = null; } break;
      case 'call-peers': m.peers.forEach((p) => addPeer(p.id)); break;
      case 'call-peer': addPeer(m.peer.id); break;
      case 'call-gone': removePeer(m.id); break;
      case 'rtc': onSignal(m.from, m.data); break;
      case 'screen': if (m.on) screens.set(m.from, m.streamId); else screens.delete(m.from); refreshScreen(); break;
      case 'media-state': { const pm = peerMedia.get(m.from) || {}; pm.mic = m.mic; pm.cam = m.cam; peerMedia.set(m.from, pm); renderTile(m.from); break; }
    }
  }

  function setUsers(list) {
    usersById = new Map(list.map((u) => [u.id, u]));
    $('userCount').textContent = list.filter((u) => !u.callOnly).length;
    $('hostOnlyWrap').hidden = me !== hostId;
    $('hostOnly').checked = hostOnly;
    for (const id of peers.keys()) renderTile(id);
  }

  // ---------------- chat ----------------
  function renderMsg(m) {
    const box = $('messages');
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    const el = document.createElement('div');
    if (m.t === 'system') { el.className = 'sys' + (/^(📊|⚠️|📶)/.test(m.text) ? ' data' : ''); el.textContent = m.text; }
    else {
      el.className = 'msg';
      el.innerHTML = '<div class="av"></div><div><div class="nm"></div><div class="tx"></div></div>';
      el.querySelector('.av').textContent = m.user.avatar;
      el.querySelector('.nm').textContent = m.user.name + '  ·  ' + fmtTime(m.ts);
      el.querySelector('.tx').textContent = m.text;
    }
    box.appendChild(el);
    if (atBottom || (m.user && m.user.id === me)) box.scrollTop = box.scrollHeight;
  }
  const sysMsg = (text) => renderMsg({ t: 'system', text });
  function showTyping(u) { $('typing').textContent = u.name + ' is typing…'; clearTimeout(showTyping.t); showTyping.t = setTimeout(() => ($('typing').textContent = ''), 2500); }
  $('chatForm').onsubmit = (e) => { e.preventDefault(); const v = $('chatInput').value.trim(); if (!v) return; send({ t: 'chat', text: v }); $('chatInput').value = ''; };
  $('chatInput').oninput = () => { if (Date.now() - (showTyping.sent || 0) > 2000) { showTyping.sent = Date.now(); send({ t: 'typing' }); } };

  // ---------------- emoji ----------------
  FX.list.forEach((em) => {
    const b = document.createElement('button'); b.textContent = em; b.title = FX.names[em] || 'React ' + em;
    if (FX.names[em]) b.classList.add('fx');
    b.onclick = () => send({ t: 'react', emoji: em });
    $('emojiBar').appendChild(b);
  });
  FX.stickerPicker($('emojiBar'), (id) => send({ t: 'react', emoji: 'st:' + id }), 'left');

  // ---------------- volumes ----------------
  function applyMovieVol() {
    const v = movieVol / 100;
    if (player && player.ready) player.setVolume(v);
    $('screenVideo').volume = v;
  }
  function applyCallVol() {
    document.querySelectorAll('.tile:not(.self) video').forEach((v) => (v.volume = callVol / 100));
  }
  $('movieVol').value = movieVol; $('callVol').value = callVol; $('eVol').value = callVol;
  $('movieVol').oninput = (e) => { movieVol = +e.target.value; store.set('movieVol', movieVol); applyMovieVol(); };
  $('callVol').oninput = $('eVol').oninput = (e) => { callVol = +e.target.value; store.set('callVol', callVol); applyCallVol(); };

  // ---------------- focus / fullscreen & chat toggle ----------------
  const focusOn = () => document.body.classList.contains('focus');
  function setFocus(on) {
    document.body.classList.toggle('focus', on);
    document.body.classList.remove('chatOpen');
    if (on && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    $('focusBtn').textContent = on ? '🗗' : '⛶';
    wake(); clampAll();
  }
  $('focusBtn').onclick = () => setFocus(!focusOn());
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && focusOn()) setFocus(false); });
  $('chatToggle').onclick = () => {
    if (focusOn()) document.body.classList.toggle('chatOpen');
    else document.body.classList.toggle('nochat');
    clampAll();
  };
  $('hideChat').onclick = () => { if (focusOn()) document.body.classList.remove('chatOpen'); else document.body.classList.add('nochat'); };
  function wake() {
    document.body.classList.remove('idle');
    clearTimeout(wake.t);
    wake.t = setTimeout(() => { if (focusOn() && !document.body.classList.contains('chatOpen')) document.body.classList.add('idle'); }, 3000);
  }
  ['mousemove', 'pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, wake, { passive: true }));
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (e.key === 'f') setFocus(!focusOn());
    if (e.key === 'c') $('chatToggle').click();
  });

  // ---------------- synced player ----------------
  let player = null, suppressUntil = 0, roomState = { playing: false, time: 0, at: 0 };
  const expectedTime = (s = roomState) => s.time + (s.playing ? (serverNow() - s.at) / 1000 : 0);
  function ytId(url) { const m = url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/); return m && m[1]; }
  function showExtNotice() {
    $('empty').querySelector('h2').textContent = 'Extension party';
    $('empty').querySelector('p').textContent = 'This party is synced through the SyncParty browser extension on the streaming site. You can still chat, react and video call here.';
    $('mediaForm').hidden = true;
  }
  function destroyPlayer() { if (player) { try { player.destroy(); } catch {} } player = null; $('playerHost').innerHTML = ''; }
  function loadMedia(url, state) {
    roomState = state || { playing: false, time: 0, at: serverNow() };
    destroyPlayer();
    $('mediaUrl').value = url || '';
    if (url) { const id = ytId(url); player = id ? makeYouTube(id) : makeHtml5(url); }
    refreshScreen();
  }
  $('mediaForm').onsubmit = (e) => {
    e.preventDefault();
    const url = $('mediaUrl').value.trim();
    if (hostOnly && me !== hostId) return toast('Only the host can change the video');
    if (url && !/^https?:\/\//i.test(url)) return toast('Paste a full link starting with https://');
    send({ t: 'media', url });
    loadMedia(url, { playing: false, time: 0, at: serverNow() });
  };
  $('hostOnly').onchange = (e) => send({ t: 'hostOnly', on: e.target.checked });

  function applyState(s) {
    roomState = { playing: s.playing, time: s.time, at: s.at };
    if (!player || !player.ready) return;
    suppressUntil = Date.now() + 900;
    const target = expectedTime();
    if (Math.abs(player.getTime() - target) > 1) player.seek(target);
    if (s.playing && !player.isPlaying()) player.play();
    if (!s.playing && player.isPlaying()) player.pause();
  }
  function localEvent(reason) {
    if (Date.now() < suppressUntil || !player) return;
    if (hostOnly && me !== hostId) { toast('Only the host can control playback'); return applyState(roomState); }
    const st = { playing: player.isPlaying(), time: player.getTime() };
    roomState = { ...st, at: serverNow() };
    send({ t: 'state', ...st, reason });
  }
  setInterval(() => {
    if (!player || !player.ready || Date.now() < suppressUntil) return;
    if (roomState.playing && player.isPlaying() && Math.abs(player.getTime() - expectedTime()) > 2) { suppressUntil = Date.now() + 900; player.seek(expectedTime()); }
  }, 3000);
  function onReady(p) { p.ready = true; applyMovieVol(); applyState(roomState); }

  function makeHtml5(url) {
    const v = document.createElement('video');
    v.controls = true; v.playsInline = true;
    $('playerHost').appendChild(v);
    const p = { ready: false, getTime: () => v.currentTime, isPlaying: () => !v.paused && !v.ended,
      play: () => v.play().catch(() => toast('Click play to start (browser autoplay rule)')), pause: () => v.pause(),
      seek: (t) => { v.currentTime = t; }, setVolume: (x) => { v.volume = x; v.muted = x === 0; },
      destroy: () => { v.pause(); v.removeAttribute('src'); v.load(); if (p.hls) p.hls.destroy(); } };
    v.addEventListener('loadedmetadata', () => onReady(p));
    v.addEventListener('play', () => localEvent('play'));
    v.addEventListener('pause', () => localEvent('pause'));
    v.addEventListener('seeked', () => localEvent('seek'));
    v.addEventListener('error', () => toast('Could not load that video link'));
    if (/\.m3u8(\?|$)/i.test(url) && !v.canPlayType('application/vnd.apple.mpegurl')) {
      loadScript('https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js').then(() => { p.hls = new window.Hls(); p.hls.loadSource(url); p.hls.attachMedia(v); });
    } else v.src = url;
    return p;
  }
  function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); }); }
  let ytApi;
  function youtubeApi() {
    if (!ytApi) ytApi = new Promise((res) => { window.onYouTubeIframeAPIReady = res; loadScript('https://www.youtube.com/iframe_api'); });
    return ytApi.then(() => window.YT);
  }
  function makeYouTube(id) {
    const div = document.createElement('div'); $('playerHost').appendChild(div);
    const p = { ready: false, yt: null, getTime: () => p.yt.getCurrentTime(), isPlaying: () => [1, 3].includes(p.yt.getPlayerState()),
      play: () => p.yt.playVideo(), pause: () => p.yt.pauseVideo(), seek: (t) => p.yt.seekTo(t, true),
      setVolume: (x) => { p.yt.setVolume(Math.round(x * 100)); x === 0 ? p.yt.mute() : p.yt.unMute(); },
      destroy: () => { clearInterval(p.poll); p.yt && p.yt.destroy(); } };
    youtubeApi().then((YT) => {
      if (player !== p) return;
      p.yt = new YT.Player(div, {
        videoId: id, width: '100%', height: '100%', playerVars: { playsinline: 1, rel: 0, modestbranding: 1, fs: 0 },
        events: {
          onReady: () => {
            onReady(p);
            let last = p.getTime(), lastAt = Date.now();
            p.poll = setInterval(() => {
              const t = p.getTime(), el = (Date.now() - lastAt) / 1000, exp = last + (p.isPlaying() ? el : 0);
              if (Math.abs(t - exp) > 1.5) localEvent('seek');
              last = t; lastAt = Date.now();
            }, 500);
          },
          onStateChange: (e) => { if (e.data === 1) localEvent('play'); else if (e.data === 2) localEvent('pause'); },
        },
      });
    });
    return p;
  }

  // ---------------- video call (mesh WebRTC, perfect negotiation) ----------------
  const peers = new Map(), peerMedia = new Map(), screens = new Map();
  let inCall = false, callWanted = false, localStream = null, screenStream = null, micOn = false, camOn = false;

  function setCallUI() {
    $('joinCall').hidden = inCall;
    ['micBtn', 'camBtn', 'leaveCall', 'sizeBtn', 'audBtn'].forEach((b) => ($(b).hidden = !inCall));
  }
  async function joinCall() {
    if (inCall) return;
    inCall = true; callWanted = true; setCallUI();
    localStream = new MediaStream();
    renderTile(me);
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
      s.getTracks().forEach((t) => localStream.addTrack(t)); micOn = camOn = true;
    } catch {
      try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => localStream.addTrack(t)); micOn = true; }
      catch { toast('No camera/mic access — you can still watch and listen'); }
    }
    updateCtrls(); renderTile(me);
    send({ t: 'call-join' });
    send({ t: 'media-state', mic: micOn, cam: camOn });
  }
  function teardownCall(keepWanted) {
    for (const id of [...peers.keys()]) removePeer(id);
    if (localStream) localStream.getTracks().forEach((t) => t.stop());
    stopScreen(true);
    localStream = null; inCall = false; micOn = camOn = false;
    if (!keepWanted) callWanted = false;
    document.querySelectorAll('.tile').forEach((t) => { stopMeter(t); t.remove(); });
    setCallUI(); postSize();
  }
  function addPeer(id) {
    if (peers.has(id) || id === me) return;
    const pc = new RTCPeerConnection({ iceServers });
    const peer = { pc, polite: me < id, makingOffer: false, ignoreOffer: false, streams: new Map(), screenSenders: [],
      level: 1, levelAt: Date.now(), up: 0, down: 0, tick: 0, bw: 0, remoteWeak: false, noVideoWanted: false, inQuality: 'good' };
    peers.set(id, peer);
    pc.onnegotiationneeded = async () => {
      try {
        peer.makingOffer = true;
        const offer = await pc.createOffer();
        if (pc.signalingState !== 'stable') return;
        await pc.setLocalDescription({ type: 'offer', sdp: tuneSdp(offer.sdp) });
        send({ t: 'rtc', to: id, data: { description: pc.localDescription } });
      } catch (e) { console.warn(e); } finally { peer.makingOffer = false; }
    };
    pc.onicecandidate = (e) => e.candidate && send({ t: 'rtc', to: id, data: { candidate: e.candidate } });
    pc.ontrack = (e) => {
      const stream = e.streams[0] || new MediaStream([e.track]);
      peer.streams.set(stream.id, stream);
      stream.onremovetrack = () => { if (!stream.getTracks().length) { peer.streams.delete(stream.id); refreshScreen(); renderTile(id); } };
      renderTile(id); refreshScreen();
    };
    pc.onconnectionstatechange = () => {
      const cs = pc.connectionState;
      if (cs === 'failed') { pc.restartIce(); console.warn('[SyncParty] connection to', id, 'failed — retrying'); }
      if (cs === 'disconnected') { // brief network drop: try to heal quickly instead of waiting for 'failed'
        clearTimeout(peer.healT); peer.healT = setTimeout(() => { if (pc.connectionState === 'disconnected') pc.restartIce(); }, 2500);
      }
      if (cs === 'connected') { tune(peer); if (audioOnly) send({ t: 'rtc', to: id, data: { note: { noVideo: true } } }); }
      renderTile(id);
    };
    peer.startedAt = Date.now();
    setTimeout(() => renderTile(id), 15000);
    if (localStream) localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
    if (screenStream) peer.screenSenders = screenStream.getTracks().map((t) => pc.addTrack(t, screenStream));
    setTimeout(() => tune(peer), 500);
    renderTile(id);
  }
  // ---------------- slow-internet adaptation ----------------
  // Each connection is measured every 3 s (available bandwidth, packet loss, delay). Camera quality
  // steps down on a weak line and back up when it recovers; on a very weak line the camera pauses
  // and VOICE keeps going. Audio always gets priority and loss protection.
  const LEVELS = [
    { name: 'great', bars: '▂▄▆█', cls: 'g', cam: { maxBitrate: 1500000, maxFramerate: 30, scale: 1 } },
    { name: 'good', bars: '▂▄▆', cls: 'g', cam: { maxBitrate: 500000, maxFramerate: 24, scale: 1.5 } },
    { name: 'weak', bars: '▂▄', cls: 'y', cam: { maxBitrate: 160000, maxFramerate: 15, scale: 2.5 } },
    { name: 'very weak', bars: '▂', cls: 'r', cam: { off: true } },
  ];
  let audioOnly = store.get('audioOnly', false);
  function tuneSdp(sdp) { // Opus voice: in-band FEC (recovers lost packets), DTX (silence costs ~nothing)
    sdp = sdp.replace(/a=rtpmap:(\d+) (VP8|VP9|H264|AV1)\/90000\r?\n/gi, (all, pt) => { // faster ramp-up on fast lines
      const has = new RegExp('a=fmtp:' + pt + ' ').test(sdp);
      return has ? all : all + 'a=fmtp:' + pt + ' x-google-start-bitrate=2500;x-google-min-bitrate=600\r\n';
    });
    sdp = sdp.replace(/a=fmtp:(\d+) ([^\r\n]*)/g, (all, pt, pr) => (new RegExp('a=rtpmap:' + pt + ' (VP8|VP9|H264|AV1)/90000').test(sdp) && !/x-google/.test(pr) && !/apt=/.test(pr) ? all + ';x-google-start-bitrate=2500;x-google-min-bitrate=600' : all));
    const m = sdp.match(/a=rtpmap:(\d+) opus\/48000/i);
    if (!m) return sdp;
    const re = new RegExp('a=fmtp:' + m[1] + ' ([^\\r\\n]*)');
    return sdp.replace(re, (all, params) => {
      let p = params;
      for (const kv of ['useinbandfec=1', 'usedtx=1', 'maxaveragebitrate=128000', 'stereo=1', 'sprop-stereo=1']) if (!p.includes(kv.split('=')[0] + '=')) p += ';' + kv;
      return 'a=fmtp:' + m[1] + ' ' + p;
    });
  }
  function tune(peer) {
    const lvl = LEVELS[peer.level];
    for (const snd of peer.pc.getSenders()) {
      const t = snd.track; if (!t) continue;
      let p; try { p = snd.getParameters(); } catch { continue; }
      if (!p.encodings || !p.encodings.length) continue; // not negotiated yet; retried later
      const e = p.encodings[0];
      if (t.kind === 'audio') {
        if (peer.screenSenders.includes(snd)) { e.maxBitrate = peer.level >= 2 ? 64000 : 160000; } else { e.maxBitrate = peer.level >= 2 ? 24000 : 48000; }
        e.priority = 'high'; e.networkPriority = 'high';
      } else if (peer.screenSenders.includes(snd)) {
        let max = QUALITY[qIdx].bps;
        if (peer.bw) max = Math.max(250000, Math.min(max, peer.bw * 0.8 - (lvl.cam.maxBitrate || 0)));
        e.maxBitrate = Math.round(max); e.maxFramerate = peer.level >= 2 ? 15 : 30; e.active = true;
        e.priority = 'high'; e.networkPriority = 'high'; p.degradationPreference = 'maintain-framerate';
      } else {
        const off = !!lvl.cam.off || audioOnly || peer.noVideoWanted;
        e.active = !off;
        if (!off) { e.maxBitrate = lvl.cam.maxBitrate; e.maxFramerate = lvl.cam.maxFramerate; e.scaleResolutionDownBy = lvl.cam.scale; }
        e.priority = 'low'; e.networkPriority = 'low'; p.degradationPreference = 'balanced';
      }
      snd.setParameters(p).catch(() => {});
    }
  }
  function setLevel(id, peer, lvl) {
    const was = peer.level;
    if (lvl === was) return;
    peer.level = lvl; peer.levelAt = Date.now(); peer.up = peer.down = 0;
    tune(peer);
    if ((lvl === 3) !== (was === 3)) send({ t: 'rtc', to: id, data: { note: { weak: lvl === 3 } } });
    if (lvl === 3) toast('Weak internet — video paused, voice continues');
    else if (was === 3) toast('Internet better — video back on');
    renderTile(id); renderTile(me);
  }
  setInterval(async () => {
    for (const [id, peer] of peers) {
      if (peer.pc.connectionState !== 'connected') continue;
      let stats; try { stats = await peer.pc.getStats(); } catch { continue; }
      let bw = 0, rtt = 0, loss = 0, inFps = null, inLoss = 0;
      stats.forEach((r) => {
        if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') {
          if (r.availableOutgoingBitrate) bw = r.availableOutgoingBitrate;
          if (r.currentRoundTripTime) rtt = r.currentRoundTripTime;
        }
        if (r.type === 'remote-inbound-rtp' && typeof r.fractionLost === 'number') loss = Math.max(loss, r.fractionLost);
        if (r.type === 'inbound-rtp' && r.kind === 'video') {
          inFps = r.framesPerSecond || 0;
          const pl = r.packetsLost || 0, pr = r.packetsReceived || 0, d = pl - (peer.lastPL || 0), dr = pr - (peer.lastPR || 0);
          peer.lastPL = pl; peer.lastPR = pr; if (d + dr > 0) inLoss = d / (d + dr);
        }
      });
      peer.bw = bw;
      let target = 0;
      if ((bw && bw < 130000) || loss > 0.2 || rtt > 1.5) target = 3;
      else if ((bw && bw < 260000) || loss > 0.08 || rtt > 0.8) target = 2;
      else if ((bw && bw < 1600000) || loss > 0.03 || rtt > 0.4) target = 1;
      if (target > peer.level) { peer.down++; peer.up = 0; if (peer.down >= 2) setLevel(id, peer, target); } // drop fast
      else if (target < peer.level) { peer.up++; peer.down = 0; if (peer.up >= 3) setLevel(id, peer, peer.level - 1); } // recover slowly
      else peer.up = peer.down = 0;
      // with the camera paused there's little traffic to measure, so try video again every 30 s
      if (peer.level === 3 && Date.now() - peer.levelAt > 30000) setLevel(id, peer, 2);
      peer.inQuality = inLoss > 0.1 ? 'bad' : inLoss > 0.03 ? 'ok' : 'good';
      if (++peer.tick % 5 === 0) tune(peer);
      renderTile(id);
    }
    if (peers.size) renderTile(me);
  }, 3000);
  function setAudioOnly(on) {
    audioOnly = on; store.set('audioOnly', on);
    for (const [id, peer] of peers) { tune(peer); send({ t: 'rtc', to: id, data: { note: { noVideo: on } } }); }
    for (const b of ['audBtn', 'eAud']) { $(b).classList.toggle('on', on); $(b).title = on ? 'Audio-only is ON (saves data on slow internet). Click to turn video back on.' : 'Audio only — best for very slow internet'; }
    toast(on ? 'Audio-only: video off both ways, voice stays clear' : 'Video back on');
    renderTile(me); for (const id of peers.keys()) renderTile(id);
  }
  async function onSignal(from, { description, candidate, note }) {
    if (!peers.has(from)) addPeer(from);
    const peer = peers.get(from), pc = peer.pc;
    if (note) {
      if ('weak' in note) peer.remoteWeak = !!note.weak;
      if ('noVideo' in note) { peer.noVideoWanted = !!note.noVideo; tune(peer); }
      renderTile(from); return;
    }
    try {
      if (description) {
        const collision = description.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
        peer.ignoreOffer = !peer.polite && collision;
        if (peer.ignoreOffer) return;
        await pc.setRemoteDescription(description);
        if (description.type === 'offer') {
          const ans = await pc.createAnswer();
          await pc.setLocalDescription({ type: 'answer', sdp: tuneSdp(ans.sdp) });
          send({ t: 'rtc', to: from, data: { description: pc.localDescription } });
        }
      } else if (candidate) {
        try { await pc.addIceCandidate(candidate); } catch (e) { if (!peer.ignoreOffer) throw e; }
      }
    } catch (e) { console.warn('rtc', e); }
  }
  function removePeer(id) {
    const p = peers.get(id); if (!p) return;
    p.pc.close(); peers.delete(id);
    const t = document.querySelector(`.tile[data-id="${id}"]`); if (t) { stopMeter(t); t.remove(); }
    refreshScreen(); postSize();
  }
  function cameraStreamOf(id) {
    const p = peers.get(id); if (!p) return null;
    const sid = screens.get(id);
    for (const s of p.streams.values()) if (s.id !== sid) return s;
    return null;
  }

  // ---- bubbles: render, drag anywhere, resize ----
  const positions = new Map(); // id -> {x,y} (free-floating mode)
  function applyBubSize() {
    document.documentElement.style.setProperty('--bub', SIZES[bubIdx] + 'px');
    $('sizeBtn').textContent = ['◦', '○', '◯'][bubIdx];
    clampAll(); postSize();
  }
  $('sizeBtn').onclick = () => { bubIdx = (bubIdx + 1) % SIZES.length; store.set('bub', bubIdx); applyBubSize(); };

  function defaultPos(tile) {
    const n = document.querySelectorAll('.tile').length - 1, s = SIZES[bubIdx];
    const sideW = document.body.classList.contains('nochat') || focusOn() ? 0 : 340;
    return { x: innerWidth - sideW - s - 28, y: 70 + n * (s + 22) };
  }
  function place(tile) {
    if (EMBED) return;
    const p = positions.get(tile.dataset.id) || defaultPos(tile);
    const s = SIZES[bubIdx];
    p.x = Math.max(4, Math.min(innerWidth - s - 4, p.x));
    p.y = Math.max(4, Math.min(innerHeight - s - 14, p.y));
    positions.set(tile.dataset.id, p);
    tile.style.left = p.x + 'px'; tile.style.top = p.y + 'px';
  }
  function clampAll() { document.querySelectorAll('.tile').forEach(place); }
  addEventListener('resize', clampAll);
  function makeDraggable(tile) {
    if (EMBED) return;
    tile.addEventListener('pointerdown', (e) => {
      const sx = e.clientX, sy = e.clientY, p0 = { ...positions.get(tile.dataset.id) };
      tile.setPointerCapture(e.pointerId); tile.classList.add('dragging');
      const mv = (ev) => { positions.set(tile.dataset.id, { x: p0.x + ev.clientX - sx, y: p0.y + ev.clientY - sy }); place(tile); };
      const up = () => { tile.classList.remove('dragging'); tile.removeEventListener('pointermove', mv); tile.removeEventListener('pointerup', up); tile.removeEventListener('pointercancel', up); };
      tile.addEventListener('pointermove', mv); tile.addEventListener('pointerup', up); tile.addEventListener('pointercancel', up);
    });
  }

  function renderTile(id) {
    if (!id || !inCall) return;
    if (id !== me && !peers.has(id)) return;
    let t = document.querySelector(`.tile[data-id="${id}"]`);
    if (!t) {
      t = document.createElement('div'); t.className = 'tile' + (id === me ? ' self' : ''); t.dataset.id = id;
      t.innerHTML = '<div class="circ"><video autoplay playsinline></video><div class="ph"></div><div class="st"></div><div class="muted"></div></div><div class="sig"></div><div class="nm"></div>';
      if (id === me) $('tiles').prepend(t); else $('tiles').appendChild(t);
      makeDraggable(t); place(t); postSize();
    }
    const u = usersById.get(id) || {};
    const stream = id === me ? localStream : cameraStreamOf(id);
    const v = t.querySelector('video');
    if (v.srcObject !== stream) { v.srcObject = stream; if (stream) attachMeter(t, stream); }
    v.muted = id === me;
    if (id !== me) v.volume = callVol / 100;
    const media = id === me ? { mic: micOn, cam: camOn } : (peerMedia.get(id) || { mic: true, cam: true });
    const peerX = peers.get(id);
    const videoPaused = id === me ? audioOnly : !!(peerX && (peerX.remoteWeak || audioOnly || peerX.noVideoWanted));
    const hasVideo = stream && stream.getVideoTracks().some((tr) => tr.readyState === 'live') && media.cam !== false && !videoPaused;
    t.querySelector('.ph').hidden = !!hasVideo;
    t.querySelector('.ph').textContent = u.avatar || (id === me ? profile.avatar : '🙂');
    t.querySelector('.nm').textContent = id === me ? 'You' : (u.name || 'Guest');
    t.querySelector('.muted').textContent = media.mic === false ? '🔇' : '';
    // connection status
    let st = '';
    const peer = peers.get(id);
    if (peer) {
      const cs = peer.pc.connectionState;
      if (cs === 'failed' || (cs !== 'connected' && Date.now() - peer.startedAt > 15000)) st = "Can't connect";
      else if (cs !== 'connected') st = 'Connecting…';
    }
    if (!st && peer && peer.remoteWeak) st = 'Weak internet · voice only';
    t.querySelector('.st').textContent = st;
    t.classList.toggle('bad', st === "Can't connect");
    // signal bars: for a friend = that connection; for you = your worst connection
    const sig = t.querySelector('.sig');
    let lvlIdx = null;
    if (peer && peer.pc.connectionState === 'connected') lvlIdx = Math.max(peer.level, peer.inQuality === 'bad' ? 2 : peer.inQuality === 'ok' ? 1 : 0);
    if (id === me && peers.size) lvlIdx = Math.max(...[...peers.values()].map((p) => p.level));
    if (lvlIdx === null) { sig.textContent = ''; sig.className = 'sig'; }
    else { const L = LEVELS[lvlIdx]; sig.textContent = L.bars; sig.className = 'sig ' + L.cls; sig.title = 'Connection: ' + L.name; }
  }

  let audioCtx;
  function attachMeter(tile, stream) {
    stopMeter(tile);
    if (!stream.getAudioTracks().length) return;
    try {
      audioCtx = audioCtx || new AudioContext();
      const src = audioCtx.createMediaStreamSource(stream), an = audioCtx.createAnalyser();
      an.fftSize = 256; src.connect(an);
      const buf = new Uint8Array(an.frequencyBinCount);
      tile._meter = setInterval(() => { an.getByteFrequencyData(buf); tile.classList.toggle('speaking', buf.reduce((a, b) => a + b, 0) / buf.length > 18); }, 200);
    } catch {}
  }
  function stopMeter(tile) { clearInterval(tile._meter); }

  async function setTrackKind(kind, on) {
    if (!localStream) return;
    let track = localStream.getTracks().find((t) => t.kind === kind);
    if (on && !track) {
      try {
        const s = await navigator.mediaDevices.getUserMedia(kind === 'audio' ? { audio: true } : { video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
        track = s.getTracks()[0]; localStream.addTrack(track);
        for (const p of peers.values()) { p.pc.addTrack(track, localStream); setTimeout(() => tune(p), 1500); }
      } catch { toast(`Couldn't access your ${kind === 'audio' ? 'microphone' : 'camera'}`); return; }
    }
    if (track) track.enabled = on;
  }
  async function toggleMic() { await setTrackKind('audio', !micOn); micOn = !!localStream && localStream.getAudioTracks().some((t) => t.enabled); afterToggle(); }
  async function toggleCam() { await setTrackKind('video', !camOn); camOn = !!localStream && localStream.getVideoTracks().some((t) => t.enabled); afterToggle(); }
  $('joinCall').onclick = joinCall;
  $('audBtn').onclick = $('eAud').onclick = () => setAudioOnly(!audioOnly);
  if (audioOnly) setTimeout(() => setAudioOnly(true), 0);
  $('leaveCall').onclick = () => { send({ t: 'call-leave' }); teardownCall(); };
  $('micBtn').onclick = $('eMic').onclick = toggleMic;
  $('camBtn').onclick = $('eCam').onclick = toggleCam;
  function afterToggle() { updateCtrls(); renderTile(me); send({ t: 'media-state', mic: micOn, cam: camOn }); }
  function updateCtrls() {
    for (const [b, on, a, z] of [['micBtn', micOn, '🎙️', '🔇'], ['eMic', micOn, '🎙️', '🔇'], ['camBtn', camOn, '📷', '🚫'], ['eCam', camOn, '📷', '🚫']]) {
      $(b).classList.toggle('off', !on); $(b).textContent = on ? a : z;
    }
    $('shareBtn').classList.toggle('on', !!screenStream);
  }

  // ---------------- screen share ----------------
  async function startScreen() {
    if (screenStream) return stopScreen();
    if (!navigator.mediaDevices.getDisplayMedia) return toast('Screen sharing needs a desktop browser');
    let s;
    try {
      s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 }, height: { ideal: QUALITY[qIdx].h } }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, selfBrowserSurface: 'exclude', systemAudio: 'include' });
    } catch { return; }
    if (!inCall) await joinCall();
    screenStream = s;
    const vt = s.getVideoTracks()[0];
    if (vt) vt.contentHint = 'motion'; // smooth movie playback rather than crisp text
    send({ t: 'screen', on: true, streamId: s.id });
    screens.set(me, s.id);
    for (const p of peers.values()) { p.screenSenders = s.getTracks().map((t) => p.pc.addTrack(t, s)); setTimeout(() => tune(p), 1500); }
    if (vt) vt.onended = () => stopScreen();
    if (player && player.isPlaying()) player.pause();
    if (!s.getAudioTracks().length) toast('Tip: pick a Chrome tab and tick "Share tab audio" so others hear it');
    refreshScreen(); updateCtrls();
  }
  function stopScreen(silent) {
    if (!screenStream) return;
    screenStream.getTracks().forEach((t) => t.stop());
    for (const p of peers.values()) { p.screenSenders.forEach((snd) => { try { p.pc.removeTrack(snd); } catch {} }); p.screenSenders = []; }
    screenStream = null; screens.delete(me);
    if (!silent) send({ t: 'screen', on: false });
    refreshScreen(); updateCtrls();
  }
  $('shareBtn').onclick = startScreen;
  $('emptyShare').onclick = startScreen;
  function refreshScreen() {
    if (EMBED) return;
    const v = $('screenVideo');
    let stream = null, who = '';
    if (screenStream) { stream = screenStream; who = 'You are sharing your screen'; }
    else for (const [uid, sid] of screens) {
      const p = peers.get(uid), s = p && p.streams.get(sid);
      if (s) { stream = s; who = ((usersById.get(uid) || {}).name || 'Someone') + ' is sharing'; break; }
    }
    if (v.srcObject !== stream) v.srcObject = stream;
    v.muted = stream === screenStream;
    v.volume = movieVol / 100;
    v.hidden = !stream; $('screenLabel').hidden = !stream; $('screenLabel').textContent = who;
    $('empty').hidden = !!stream || !!player;
    if (!stream && screens.size && !inCall) { $('empty').hidden = false; $('empty').querySelector('p').textContent = 'Someone is sharing their screen — join the call to see it.'; }
  }

  // ---------------- data usage ----------------
  // Live count of what THIS browser moved through the Cloudflare relay in this session
  let relayBytes = 0, directBytes = 0;
  const lastBytes = new Map();
  setInterval(async () => {
    for (const [id, p] of peers) {
      try {
        const stats = await p.pc.getStats();
        let pair = null; const cands = {};
        stats.forEach((r) => {
          if (r.type === 'transport' && r.selectedCandidatePairId) pair = stats.get(r.selectedCandidatePairId);
          if (r.type === 'local-candidate' || r.type === 'remote-candidate') cands[r.id] = r;
        });
        if (!pair) stats.forEach((r) => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r; });
        if (!pair) continue;
        const total = (pair.bytesReceived || 0) + (pair.bytesSent || 0);
        const prev = lastBytes.get(id + pair.id) || 0;
        const delta = Math.max(0, total - prev); lastBytes.set(id + pair.id, total);
        const relayed = [cands[pair.localCandidateId], cands[pair.remoteCandidateId]].some((c) => c && c.candidateType === 'relay');
        if (relayed) relayBytes += delta; else directBytes += delta;
      } catch {}
    }
  }, 5000);
  const mb = (b) => b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : Math.round(b / 1e6) + ' MB';
  function sessionLine() {
    return `📶 This session (your browser): ${mb(relayBytes)} through the relay` + (directBytes > 1e6 ? `, ${mb(directBytes)} direct (free)` : '') +
      ` · screen-share quality: ${QUALITY[qIdx].label} (${QUALITY[qIdx].gbh})`;
  }
  $('dataBtn').onclick = () => { send({ t: 'usage' }); renderMsg({ t: 'system', text: sessionLine() }); };
  function applyQuality() {
    $('qualBtn').textContent = QUALITY[qIdx].label;
    $('qualBtn').title = `Screen-share quality: ${QUALITY[qIdx].label} (${QUALITY[qIdx].gbh}). Click to change.`;
    for (const p of peers.values()) tune(p);
    if (screenStream) { const vt = screenStream.getVideoTracks()[0]; if (vt) vt.applyConstraints({ height: { ideal: QUALITY[qIdx].h }, frameRate: { ideal: 30 } }).catch(() => {}); }
  }
  $('qualBtn').onclick = () => {
    qIdx = (qIdx + 1) % QUALITY.length; store.set('quality', qIdx); applyQuality();
    toast(`Screen-share quality: ${QUALITY[qIdx].label} — ${QUALITY[qIdx].gbh}`);
  };
  applyQuality();

  // ---------------- embed <-> extension messaging ----------------
  function postSize() {
    if (!EMBED || window.parent === window) return;
    requestAnimationFrame(() => {
      const r = $('embedWrap').getBoundingClientRect();
      window.parent.postMessage({ sp: 'size', w: Math.ceil(r.width), h: Math.ceil(r.height) }, '*');
    });
  }
  if (EMBED) {
    new ResizeObserver(postSize).observe($('embedWrap'));
    window.addEventListener('message', (e) => {
      if (e.source !== window.parent || !e.data || e.data.sp !== 'cfg') return;
      const c = e.data;
      if (typeof c.size === 'number') { bubIdx = Math.max(0, Math.min(2, c.size)); applyBubSize(); }
      if (typeof c.vertical === 'boolean') { document.body.classList.toggle('vertical', c.vertical); postSize(); }
      if (typeof c.volume === 'number') { callVol = c.volume; applyCallVol(); }
    });
  }

  // ---------------- misc ----------------
  $('inviteBtn').onclick = async () => {
    const link = location.origin + '/r/' + ROOM;
    try { await navigator.clipboard.writeText(link); toast('Invite link copied!'); } catch { prompt('Copy this link:', link); }
  };

  applyBubSize();
  setCallUI();
  askProfile().then(connect);
})();
