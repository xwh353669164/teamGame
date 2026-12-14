/**
 * public/client.js
 * 《表面队友 2.0：潮玩机甲工坊大逃亡》客户端核心引擎
 * - 1600x1120 亮色 3D 潮玩机甲工坊平滑镜头跟随渲染 + 右上角实时雷达小地图
 * - 停电手电筒动态光照遮罩、3 种潮玩机械怪动画、脉冲射击弹道、翻滚残影、漫画喊话气泡
 * - 电脑键鼠瞄准射击 + 手机横屏双区摇杆/自动索敌射击键 + 紧急会议一键甩锅投票
 */

(() => {
  'use strict';

  const PLAYER_R = 15;
  const BASE_SPEED = 205;
  const CARRY_SPEED_MULT = 0.78;
  const OVERDRIVE_SPEED_MULT = 1.28;

  // ======================== 1. Web Audio 实时合成音效引擎 ========================
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.muted = localStorage.getItem('st_muted') === '1';
    }
    ensure() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return this.ctx;
    }
    toggleMute() {
      this.muted = !this.muted;
      localStorage.setItem('st_muted', this.muted ? '1' : '0');
      if (!this.muted) this.ensure();
      return this.muted;
    }
    tone(f0, f1, dur, type = 'sine', peak = 0.14, delay = 0) {
      const ctx = this.ensure();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(f0, now);
      if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), now + dur);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }
    noise(dur = 0.16, freq = 900, peak = 0.18) {
      const ctx = this.ensure();
      if (!ctx) return;
      const len = Math.floor(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.setValueAtTime(freq, ctx.currentTime);
      const g = ctx.createGain();
      g.gain.setValueAtTime(peak, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
      src.connect(flt);
      flt.connect(g);
      g.connect(ctx.destination);
      src.start();
    }
    play(name) {
      if (this.muted) return;
      switch (name) {
        case 'shoot':
          this.tone(860, 290, 0.09, 'triangle', 0.11);
          break;
        case 'dash':
          this.noise(0.11, 1400, 0.14);
          this.tone(360, 680, 0.11, 'sine', 0.10);
          break;
        case 'mobHit':
          this.tone(240, 120, 0.07, 'square', 0.08);
          break;
        case 'mobKill':
          this.noise(0.15, 700, 0.18);
          this.tone(520, 980, 0.14, 'triangle', 0.13);
          break;
        case 'hit':
          this.tone(190, 75, 0.16, 'sawtooth', 0.17);
          break;
        case 'down':
          this.tone(520, 180, 0.35, 'sawtooth', 0.16);
          this.tone(440, 140, 0.35, 'triangle', 0.14, 0.12);
          break;
        case 'revive':
          this.tone(523, 659, 0.12, 'sine', 0.15, 0);
          this.tone(659, 1046, 0.24, 'triangle', 0.16, 0.1);
          break;
        case 'pickup':
          this.tone(620, 920, 0.11, 'sine', 0.13);
          break;
        case 'deliver':
          this.tone(587, 880, 0.12, 'triangle', 0.15, 0);
          this.tone(880, 1175, 0.22, 'sine', 0.16, 0.1);
          break;
        case 'escapeOpen':
          this.tone(523, 523, 0.18, 'triangle', 0.15, 0);
          this.tone(659, 659, 0.18, 'triangle', 0.15, 0.08);
          this.tone(784, 1046, 0.36, 'sine', 0.18, 0.16);
          break;
        case 'alarm':
          this.tone(740, 480, 0.22, 'sawtooth', 0.16, 0);
          this.tone(740, 480, 0.22, 'sawtooth', 0.16, 0.24);
          break;
        case 'explosion':
          this.noise(0.42, 420, 0.26);
          this.tone(140, 42, 0.38, 'sawtooth', 0.2);
          break;
        case 'sabotage':
          this.tone(310, 190, 0.18, 'square', 0.13);
          break;
        case 'portal':
          this.tone(280, 1120, 0.15, 'sine', 0.14, 0);
          this.tone(1120, 420, 0.15, 'triangle', 0.12, 0.09);
          break;
        default:
          break;
      }
    }
  }
  const sfx = new SoundEngine();

  // ======================== 2. 预加载亮色 3D 潮玩工坊贴图 ========================
  const tex = { floor: null, wall: null };
  function preloadAssets() {
    [['floor', '../assets/toy-floor.jpg'], ['wall', '../assets/toy-wall.jpg']].forEach(([k, src]) => {
      const img = new Image();
      img.onload = () => {
        tex[k] = img;
        app.mapCacheKey = '';
      };
      img.src = src;
    });
  }

  // ======================== 3. 全局状态 ========================
  const socket = io('/workshop', { autoConnect: true, transports: ['websocket', 'polling'], upgrade: true });

  const app = {
    screen: 'entry',
    roomCode: sessionStorage.getItem('st_room_code') || '',
    sessionToken: sessionStorage.getItem('st_session_token') || '',
    playerId: sessionStorage.getItem('st_player_id') || '',
    hostId: '',
    lobbyData: null,

    mapMeta: null,
    mapCacheCanvas: null,
    mapCacheKey: '',
    lightCanvas: null,
    snapshot: null,
    lastSnapAt: 0,

    // 平滑相机与渲染位置
    camX: 800,
    camY: 560,
    zoom: 1.0,
    viewW: 1280,
    viewH: 800,
    renderPlayers: new Map(),

    // 特效队列
    particles: [],
    ringWaves: [],
    floatTexts: [],
    shakeTime: 0,
    shakeMag: 0,

    // 输入状态
    keys: new Set(),
    mouseScreenX: 640,
    mouseScreenY: 400,
    mouseDown: false,
    touchShootHeld: false,
    aimAngle: -Math.PI / 2,
    joyActive: false,
    joyPointerId: null,
    joyDx: 0,
    joyDy: 0,
    curInputX: 0,
    curInputY: 0,
    lastSentDx: 0,
    lastSentDy: 0,
    lastSentAim: 0,
    lastInputSentAt: 0,
    pendingInputTimer: null,
    lastClientShootAt: 0,

    // 手机自动横屏
    isRotatedLandscape: false,
    autoLandscapeDisabled: false,
    pingMs: 0,

    // 紧急会议状态
    meetingData: null,
    selectedSuspectId: null
  };

  const $ = (id) => document.getElementById(id);
  const screens = {
    entry: $('screen-entry'),
    lobby: $('screen-lobby'),
    game: $('screen-game'),
    meeting: $('screen-meeting'),
    final: $('screen-final')
  };

  const canvas = $('game-canvas');
  const ctx = canvas.getContext('2d');
  const miniCanvas = $('minimap-canvas');
  const miniCtx = miniCanvas ? miniCanvas.getContext('2d') : null;

  // ======================== 4. 界面切换与手机自动满屏横屏 ========================
  function syncOrientation() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isTouch = window.matchMedia('(pointer: coarse)').matches ||
      /Mobi|Android|iPhone|iPad|iPod|MicroMessenger/i.test(navigator.userAgent);
    const isPortraitPhone = (isTouch || vw <= 480) && vw <= 900 && vh > vw;
    const shouldRotate = app.screen === 'game' && isPortraitPhone && !app.autoLandscapeDisabled;
    app.isRotatedLandscape = shouldRotate;
    document.body.classList.toggle('mobile-auto-landscape', shouldRotate);

    const fsBtn = $('btn-fullscreen-land');
    if (fsBtn) {
      if (isPortraitPhone) fsBtn.textContent = shouldRotate ? '竖屏' : '横屏';
      else fsBtn.textContent = document.fullscreenElement ? '退出' : '全屏';
    }
  }

  function resizeViewport() {
    syncOrientation();
    if (app.screen !== 'game') return;
    const stage = screens.game;
    const w = stage.clientWidth || window.innerWidth;
    const h = stage.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(320, Math.floor(w * dpr));
    canvas.height = Math.max(200, Math.floor(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    app.viewW = w;
    app.viewH = h;
    // 动态缩放：保证桌面与手机横屏都能看到宽敞爽快的大视野（约 920~1060 世界像素宽）
    app.zoom = Math.max(0.68, Math.min(1.18, Math.min(w / 960, h / 580)));
  }

  window.addEventListener('resize', resizeViewport);
  window.addEventListener('orientationchange', () => setTimeout(resizeViewport, 120));

  function showScreen(name) {
    app.screen = name;
    for (const [k, el] of Object.entries(screens)) el.classList.toggle('active', k === name);
    document.body.classList.toggle('bg-dim', name === 'lobby' || name === 'meeting' || name === 'final');
    document.body.classList.toggle('bg-game', name === 'game');
    syncOrientation();
    if (name === 'game') requestAnimationFrame(resizeViewport);
  }

  function showToast(msg, isError = false) {
    const box = $('toast-container');
    const el = document.createElement('div');
    el.className = 'toast' + (isError ? ' error' : '');
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }

  function updateMuteButtons() {
    $('btn-mute-lobby').textContent = sfx.muted ? '音效: 关' : '音效: 开';
    $('btn-mute-game').textContent = sfx.muted ? '🔇' : '🔊';
  }

  function saveSession(roomCode, playerId, sessionToken) {
    app.roomCode = roomCode;
    app.playerId = playerId;
    app.sessionToken = sessionToken;
    sessionStorage.setItem('st_room_code', roomCode);
    sessionStorage.setItem('st_player_id', playerId);
    sessionStorage.setItem('st_session_token', sessionToken);
  }

  function clearSession() {
    app.roomCode = '';
    app.playerId = '';
    sessionStorage.removeItem('st_room_code');
    sessionStorage.removeItem('st_player_id');
  }

  function getNickname() {
    let val = $('nickname-input').value.trim();
    if (!val) {
      const names = ['机甲泡芙', '电锯老六', '搬砖侠', '影帝豆豆', '闪电扳手', '正义小圆'];
      val = names[Math.floor(Math.random() * names.length)] + Math.floor(10 + Math.random() * 89);
      $('nickname-input').value = val;
    }
    localStorage.setItem('st_nickname', val);
    return val;
  }

  // ======================== 5. 大厅、身份开局、会议与终局 UI ========================
  function renderLobby(data) {
    app.lobbyData = data;
    app.hostId = data.hostId;
    const isHost = data.hostId === app.playerId;

    $('lobby-room-code').textContent = data.roomCode;
    $('lobby-player-count').textContent = `(${data.players.length}/8)`;
    $('lobby-sab-badge').textContent = `内鬼 ${data.saboteurCount} 名`;

    const grid = $('lobby-players-grid');
    grid.innerHTML = '';
    for (let i = 0; i < 8; i++) {
      const p = data.players[i];
      const card = document.createElement('div');
      if (p) {
        card.className = 'seat-card' + (p.id === app.playerId ? ' is-self' : '');
        const tags = [];
        if (p.isHost) tags.push('房主');
        if (p.id === app.playerId) tags.push('本机');
        if (p.isAI) tags.push('戏精AI');
        if (!p.connected) tags.push('重连中');
        card.innerHTML = `
          <div class="seat-avatar" style="background:${p.avatarColor}"></div>
          <div class="seat-info">
            <span class="seat-name"></span>
            <span class="seat-tags">${tags.join(' · ') || '已就绪'}</span>
          </div>`;
        card.querySelector('.seat-name').textContent = p.name;
      } else {
        card.className = 'seat-card empty';
        card.innerHTML = `
          <div class="seat-avatar" style="background:#1e293b;border-color:#475569"></div>
          <div class="seat-info">
            <span class="seat-name">等待机甲加入...</span>
            <span class="seat-tags">空席位</span>
          </div>`;
      }
      grid.appendChild(card);
    }

    const msg = $('lobby-validation-msg');
    msg.textContent = data.validationMessage;
    msg.className = 'validation-msg ' + (data.canStart ? 'ok' : 'bad');

    $('chk-solo-bots').checked = Boolean(data.soloDebugMode);
    $('chk-solo-bots').disabled = !isHost;

    // 单人调试身份体验偏好
    const prefBox = $('solo-role-pref-box');
    prefBox.classList.toggle('hidden', !data.soloDebugMode);
    if (data.soloDebugMode) {
      $('btn-pref-random').classList.toggle('active', data.rolePreference === 'RANDOM');
      $('btn-pref-agent').classList.toggle('active', data.rolePreference === 'AGENT');
      $('btn-pref-sab').classList.toggle('active', data.rolePreference === 'SABOTEUR');
      $('btn-pref-random').disabled = !isHost;
      $('btn-pref-agent').disabled = !isHost;
      $('btn-pref-sab').disabled = !isHost;
    }

    $('btn-sab-auto').disabled = !isHost;
    $('btn-sab-1').disabled = !isHost;
    $('btn-sab-2').disabled = !isHost || data.players.length < 6;

    const startBtn = $('btn-start-game');
    if (isHost) {
      startBtn.disabled = !data.canStart;
      startBtn.innerHTML = data.canStart
        ? '<svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg><span>全员出击 · 进入机甲工坊</span>'
        : '<span>等待满足 3 人发车</span>';
    } else {
      startBtn.disabled = true;
      startBtn.textContent = '等待房主发车...';
    }
  }

  function showRoleIntro(payload) {
    app.mapMeta = payload.mapMeta;
    app.snapshot = null;
    app.renderPlayers.clear();
    app.particles = [];
    app.ringWaves = [];
    app.floatTexts = [];
    app.camX = payload.mapMeta.reactor.x;
    app.camY = payload.mapMeta.reactor.y;

    showScreen('game');
    $('overlay-ejection').classList.add('hidden');
    $('overlay-intro').classList.remove('hidden');
    $('event-banner').classList.add('hidden');
    $('status-footer-bar').classList.add('hidden');

    const isSab = payload.myRole === 'SABOTEUR';
    $('intro-role-count').textContent = `${payload.totalPlayers}人行动 · 含${payload.totalSaboteurs}名内鬼`;
    const emblem = $('intro-role-emblem');
    emblem.textContent = isSab ? '黑心内鬼' : '正牌特工';
    emblem.style.background = isSab ? '#e11d48' : '#0284c7';
    emblem.style.borderColor = isSab ? '#fda4af' : '#7dd3fc';
    emblem.style.color = '#ffffff';

    if (isSab) {
      const peerStr = payload.saboteurPeers && payload.saboteurPeers.length
        ? `同伙内鬼：${payload.saboteurPeers.join('、')}。`
        : '你是唯一潜伏的黑心内鬼！';
      $('intro-role-mission').textContent = `${peerStr} 暗中拉闸停电(Q)、掉包假电池(F)、放怪潮(C)，趁黑开枪放倒好人并靠演技甩锅！`;
      $('intro-note-head').textContent = '内鬼独家秘籍';
      $('intro-note-body').textContent = '全厂停电后，你的手电筒视野更大，且脉冲枪子弹可以直接重创好人！先假装搬核获取信任再背刺！';
    } else {
      $('intro-role-mission').textContent = '与队友联手击退机械怪潮，将 4 颗能量核心运进中央反应堆启动逃生舱，或拍铃投票放逐黑心内鬼！';
      $('intro-note-head').textContent = '团队协作锦囊';
      $('intro-note-body').textContent = '扛着能量核心时无法开枪，快按 2 喊队友掩护！发现停电冲去东南角拉电闸，看到假电池爆炸马上拍铃对质！';
    }

    $('intro-timer').textContent = Math.ceil(payload.stateTimer || 5);
    applyRoleHUD(payload.myRole);
  }

  function applyRoleHUD(role) {
    const isSab = role === 'SABOTEUR';
    const pill = $('hud-role-pill');
    pill.className = 'role-pill ' + (isSab ? 'saboteur' : 'agent');
    $('hud-role-text').textContent = isSab ? '黑心内鬼' : '正牌特工';
    $('sabotage-bar').classList.toggle('hidden', !isSab);
  }

  function renderMeeting(data) {
    app.meetingData = data;
    showScreen('meeting');
    $('meeting-timer').textContent = data.timeLeft;
    $('meeting-title').textContent = `🚨 ${data.callerName} 召集的紧急对质会议！`;
    $('meeting-subtitle').textContent = `${data.reason} — 选定嫌疑人即可一键甩锅指控或直接弹簧弹飞放逐！`;
    $('meeting-vote-progress').textContent = `已投票 ${data.votedCount} / ${data.totalVoters}`;

    const grid = $('meeting-candidates-grid');
    grid.innerHTML = '';
    for (const p of data.players) {
      const isDead = p.eliminated || p.escaped;
      const isSelected = app.selectedSuspectId === p.id;
      const isPeerSab = data.saboteurIds && data.saboteurIds.includes(p.id);
      const card = document.createElement('div');
      card.className = 'polaroid-card' +
        (isDead ? ' dead' : '') +
        (isSelected ? ' selected' : '') +
        (p.hasVoted ? ' voted-badge' : '');
      card.innerHTML = `
        <span class="polaroid-stamp">弹飞TA</span>
        <div class="polaroid-photo">
          <div class="seat-avatar" style="background:${p.avatarColor}"></div>
        </div>
        <div class="polaroid-name"></div>
        <div class="polaroid-score">${p.eliminated ? '已退场' : p.escaped ? '已撤离' : p.downed ? '曾倒地' : isPeerSab ? '同伙内鬼' : '存活嫌疑人'}</div>
      `;
      card.querySelector('.polaroid-name').textContent = p.name + (p.id === app.playerId ? ' (你)' : '');
      if (!isDead && p.id !== app.playerId) {
        card.addEventListener('click', () => {
          if (data.myVote !== null || !data.canVote) return;
          app.selectedSuspectId = app.selectedSuspectId === p.id ? null : p.id;
          renderMeeting(app.meetingData);
        });
      }
      grid.appendChild(card);
    }

    // 聊天流
    const log = $('meeting-chat-log');
    log.innerHTML = '';
    for (const m of data.messages) {
      const div = document.createElement('div');
      div.className = 'mchat-item' + (m.system ? ' sys' : '');
      if (m.system) {
        div.textContent = m.text;
      } else {
        div.innerHTML = `<strong style="color:${m.avatarColor || '#fde047'}"></strong>：<span></span>`;
        div.querySelector('strong').textContent = m.senderName;
        div.querySelector('span').textContent = m.text;
      }
      log.appendChild(div);
    }
    log.scrollTop = log.scrollHeight;

    // 快捷甩锅短语
    const phrasesBox = $('meeting-quick-phrases');
    phrasesBox.innerHTML = '';
    const selTarget = data.players.find(x => x.id === app.selectedSuspectId);
    for (const ph of (data.phrases || [])) {
      const b = document.createElement('button');
      b.className = 'phrase-chip';
      b.type = 'button';
      b.textContent = selTarget ? `指认[${selTarget.name}]：${ph.label}` : ph.label;
      b.addEventListener('click', () => {
        const text = selTarget ? `我怀疑【${selTarget.name}】：${ph.label}` : ph.label;
        socket.emit('meetingChat', { text });
      });
      phrasesBox.appendChild(b);
    }

    // 投票确认按钮
    const btnVote = $('btn-confirm-vote');
    const btnSkip = $('btn-vote-skip');
    if (!data.canVote) {
      btnVote.disabled = true;
      btnSkip.disabled = true;
      btnVote.textContent = '你已退场/撤离，本轮观战中...';
    } else if (data.myVote !== null) {
      btnVote.disabled = true;
      btnSkip.disabled = true;
      btnVote.textContent = '✅ 已锁定投票，等待其他人...';
    } else {
      btnSkip.disabled = false;
      btnVote.disabled = !selTarget;
      btnVote.textContent = selTarget ? `确认弹飞【${selTarget.name}】！` : '请先点击上方头像选择嫌疑人';
    }
  }

  function showEjectionOverlay(data) {
    app.selectedSuspectId = null;
    showScreen('game');
    $('overlay-intro').classList.add('hidden');
    $('overlay-ejection').classList.remove('hidden');

    const av = $('ej-avatar');
    av.style.background = data.ejectedColor || '#64748b';
    av.style.display = data.ejectedName ? 'block' : 'none';
    $('ej-headline').textContent = data.headline;
    $('ej-reveal').textContent = data.revealRoleText || '工坊行动将在几秒后继续...';
    sfx.play(data.wasSaboteur ? 'escapeOpen' : 'alarm');

    const tally = $('ej-tally');
    tally.innerHTML = '';
    for (const t of (data.tallyList || [])) {
      if (t.votes <= 0) continue;
      const chip = document.createElement('span');
      chip.className = 'tally-chip';
      chip.textContent = `${t.name}: ${t.votes} 票`;
      tally.appendChild(chip);
    }
    const sk = document.createElement('span');
    sk.className = 'tally-chip';
    sk.textContent = `跳过: ${data.skipVotes} 票`;
    tally.appendChild(sk);
  }

  const AWARD_SVGS = {
    MECH_SLAYER: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
    TEAM_HERO: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 21s-7-4.5-9-9.5C1.5 7.5 4.5 4 8 4c2 0 3.2 1 4 2.2C12.8 5 14 4 16 4c3.5 0 6.5 3.5 5 7.5-2 5-9 9.5-9 9.5z"/></svg>',
    SHADOW_ACTOR: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="9"/><path d="M9 10h.01M15 10h.01M9.5 15a3.5 3.5 0 0 0 5 0"/></svg>',
    MATCH_MVP: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 2l3 7h7l-5.5 4.2L18.5 21 12 16.5 5.5 21l2-7.8L2 9h7z"/></svg>'
  };

  function renderFinalResult(data) {
    showScreen('final');
    app.hostId = data.hostId;
    const isHost = data.hostId === app.playerId;
    const sum = data.summary;

    $('final-winner-banner').textContent = sum.winnerTitle;
    $('final-win-reason').textContent = sum.winReason;
    $('final-reactor-badge').textContent = `反应堆 ${sum.reactorEnergy}%`;
    sfx.play('escapeOpen');

    const awardsGrid = $('final-awards-grid');
    awardsGrid.innerHTML = '';
    sum.awards.forEach((aw, idx) => {
      const card = document.createElement('div');
      card.className = `award-card st-${idx % 4}`;
      card.innerHTML = `
        <div class="award-head">
          <span class="award-title">${aw.title}</span>
          <span class="award-badge-ico">${AWARD_SVGS[aw.id] || ''}</span>
        </div>
        <div class="award-winner">
          <span class="rr-dot" style="background:${aw.avatarColor}"></span>
          <span class="aw-name"></span>
        </div>
        <span class="award-detail">${aw.detail}</span>`;
      card.querySelector('.aw-name').textContent = aw.playerName;
      awardsGrid.appendChild(card);
    });

    const table = $('final-players-table');
    table.innerHTML = '';
    for (const p of sum.players) {
      const row = document.createElement('div');
      row.className = 'final-p-row';
      const roleColor = p.role === 'SABOTEUR' ? '#ff5c77' : '#38bdf8';
      const detail = p.role === 'SABOTEUR'
        ? `停电 ${p.stats.blackouts}次 · 假核 ${p.stats.fakeCoresPlanted}颗 · 偷袭 ${p.stats.sabotageHits}次 · 杀怪 ${p.stats.kills}`
        : `杀怪 ${p.stats.kills}台 · 真核 ${p.stats.coresDelivered}颗 · 救人 ${p.stats.revives}次 · 修电 ${p.stats.powerFixes}次`;
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;min-width:0">
          <span class="rr-dot" style="background:${p.avatarColor};flex-shrink:0"></span>
          <div style="min-width:0">
            <div>
              <strong class="fp-name"></strong>
              <span class="final-team-tag" style="color:${roleColor};margin-left:6px">${p.roleName}</span>
            </div>
            <div style="font-size:11.5px;color:#94a3b8;font-weight:700;margin-top:2px">${detail}</div>
          </div>
        </div>
        <strong style="font-size:16px;color:#ffd43b;white-space:nowrap">${p.stats.score} 分</strong>`;
      row.querySelector('.fp-name').textContent = p.name + (p.id === app.playerId ? ' (你)' : '');
      table.appendChild(row);
    }

    $('btn-play-again').disabled = !isHost;
    $('btn-back-lobby').disabled = !isHost;
  }

  // ======================== 6. 局内实时 HUD 更新 ========================
  function updateHUD(snap) {
    applyRoleHUD(snap.self.role);

    // 血量与护盾
    const hpPct = Math.max(0, Math.min(100, snap.self.hp));
    const hpEl = $('hud-hp-fill');
    hpEl.style.width = `${hpPct}%`;
    hpEl.classList.toggle('low', hpPct <= 35);
    $('hud-shield-fill').style.width = `${Math.min(100, (snap.self.shield || 0) * 2)}%`;
    $('hud-hp-text').textContent = hpPct;
    $('hud-zone-chip').textContent = snap.self.zoneName || '工坊';

    // 反应堆能量与倒计时
    $('hud-reactor-fill').style.width = `${snap.reactorEnergy}%`;
    $('hud-reactor-pct').textContent = `${snap.reactorEnergy}%`;
    const timerEl = $('hud-timer');
    timerEl.textContent = `${Math.ceil(snap.timeLeft)}s`;
    timerEl.classList.toggle('urgent', snap.timeLeft <= 25);

    const alertChip = $('hud-alert-chip');
    if (snap.blackout) {
      alertChip.classList.remove('hidden');
      alertChip.textContent = `🔦 停电 ${Math.ceil(snap.blackoutLeft)}s · 去东南修电!`;
    } else if (snap.escapeOpen) {
      alertChip.classList.remove('hidden');
      alertChip.textContent = snap.podCountdown > 0 ? `🚀 升空 ${Math.ceil(snap.podCountdown)}s!` : '🚀 逃生舱已开启!';
    } else {
      alertChip.classList.add('hidden');
    }

    $('hud-score-chip').textContent = `${snap.self.score} 分`;

    // 翻滚冷却扇形遮罩
    const cd = snap.self.dashCd || 0;
    const maxCd = snap.self.dashCdMax || 2.2;
    const deg = cd > 0.02 ? Math.min(360, Math.round((cd / maxCd) * 360)) : 0;
    const grad = deg > 0 ? `conic-gradient(rgba(15, 23, 42, 0.82) ${deg}deg, transparent ${deg}deg)` : 'none';
    const cdTxt = cd > 0.02 ? `${cd.toFixed(1)}s` : '就绪';
    $('pc-dash-cd-mask').style.background = grad;
    $('pc-dash-cd').textContent = cdTxt;
    $('touch-dash-cd-mask').style.background = grad;
    $('touch-dash-cd').textContent = cdTxt;

    // 内鬼破坏技冷却
    if (snap.self.sabotageCd) {
      const s = snap.self.sabotageCd;
      $('cd-sab-blackout').textContent = s.blackout > 0 ? `${s.blackout}s` : '就绪';
      $('btn-sab-blackout').classList.toggle('on-cd', s.blackout > 0 || snap.blackout);
      $('cd-sab-fake').textContent = s.fakeCore > 0 ? `${s.fakeCore}s` : '就绪';
      $('btn-sab-fake').classList.toggle('on-cd', s.fakeCore > 0);
      $('cd-sab-horde').textContent = s.horde > 0 ? `${s.horde}s` : '就绪';
      $('btn-sab-horde').classList.toggle('on-cd', s.horde > 0);
    }

    // 情境交互浮标提示 + 动态更新互动按钮文案
    const me = snap.players.find(p => p.isSelf);
    const meta = app.mapMeta;
    let promptText = '';
    let btnLabel = '互动';
    if (me && !me.downed && !me.eliminated && !me.escaped && meta) {
      if (snap.self.carryingCore) {
        if (Math.hypot(me.x - meta.reactor.x, me.y - meta.reactor.y) <= meta.reactor.interactRadius) {
          promptText = '按 E 将能量核心插入中央反应堆！';
          btnLabel = '交付核心';
        } else {
          promptText = snap.self.carryingFake
            ? '😈 你正扛着【伪造假核】，运去反应堆或按 E 抛给别人背锅！'
            : '正扛能量核心（无法开枪）· 运回中央反应堆 或 按 E 传给队友';
          btnLabel = '抛传核心';
        }
      } else if (snap.blackout && Math.hypot(me.x - meta.powerSwitch.x, me.y - meta.powerSwitch.y) <= meta.powerSwitch.interactRadius) {
        promptText = '按 E 拉上总电闸，立即恢复全厂照明 (+35分)！';
        btnLabel = '拉闸修电';
      } else if (Math.hypot(me.x - meta.meetingBell.x, me.y - meta.meetingBell.y) <= meta.meetingBell.interactRadius) {
        promptText = snap.meetingCooldown > 0
          ? `紧急拍铃冷却中 (${snap.meetingCooldown}s)`
          : `按 E 拍响警铃召开全员紧急会议！(剩余 ${snap.self.bellsLeft} 次)`;
        btnLabel = '拍铃开会';
      } else {
        const nearCore = snap.cores.find(c => !c.carrierId && Math.hypot(me.x - c.x, me.y - c.y) <= 46);
        if (nearCore) {
          promptText = '按 E 扛起能量核心（运回中央反应堆）';
          btnLabel = '扛起核心';
        }
      }
    }

    $('pc-interact-label').textContent = btnLabel;
    $('touch-interact-label').textContent = btnLabel;
    const pr = $('context-prompt');
    if (promptText) {
      pr.textContent = promptText;
      pr.classList.remove('hidden');
    } else {
      pr.classList.add('hidden');
    }

    // 底部状态条（倒地求救 / 撤离观战 / 已淘汰观战）
    const stBar = $('status-footer-bar');
    if (me && me.downed) {
      stBar.className = 'status-footer-bar';
      stBar.textContent = `🆘 你已倒地！剩余 ${me.bleedoutLeft}s · 快按 1 喊队友贴近 1.8 秒把你拉起！`;
    } else if (me && me.escaped) {
      stBar.className = 'status-footer-bar safe';
      stBar.textContent = '🚀 你已安全进入逃生舱！正在观战队友撤离...';
    } else if (me && me.eliminated) {
      stBar.className = 'status-footer-bar';
      stBar.textContent = '👻 你已退场，正在幽灵视角观战工坊战况...';
    } else {
      stBar.classList.add('hidden');
    }

    // 顶部事件横幅
    const bn = $('event-banner');
    if (snap.banner) {
      bn.className = `event-banner ${snap.banner.style || 'info'}`;
      bn.textContent = snap.banner.text;
    } else {
      bn.classList.add('hidden');
    }
  }

  // ======================== 7. 特效事件消费 ========================
  function spawnParticles(x, y, color, count = 12, speed = 110) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 35 + Math.random() * speed;
      app.particles.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        color,
        size: 2.8 + Math.random() * 3.5,
        age: 0,
        maxAge: 0.35 + Math.random() * 0.25
      });
    }
  }

  function triggerShake(mag, dur) {
    app.shakeMag = Math.max(app.shakeMag, mag);
    app.shakeTime = Math.max(app.shakeTime, dur);
  }

  function consumeEvents(events) {
    if (!Array.isArray(events)) return;
    for (const e of events) {
      if (e.sound) sfx.play(e.sound);
      if (e.type === 'floatText') {
        app.floatTexts.push({ x: e.x, y: e.y, text: e.text, color: e.color || '#fff', age: 0, maxAge: 1.25 });
      } else if (e.type === 'mobHit') {
        spawnParticles(e.x, e.y, '#fbbf24', 7, 90);
      } else if (e.type === 'mobKill') {
        triggerShake(5, 0.14);
        spawnParticles(e.x, e.y, '#fb923c', 18, 140);
        app.ringWaves.push({ x: e.x, y: e.y, maxR: 46, color: '#facc15', lw: 3.5, age: 0, maxAge: 0.3 });
      } else if (e.type === 'playerHit') {
        triggerShake(5, 0.15);
        spawnParticles(e.x, e.y, '#f43f5e', 10, 110);
      } else if (e.type === 'playerDown') {
        triggerShake(8, 0.22);
        app.ringWaves.push({ x: e.x, y: e.y, maxR: 75, color: '#f43f5e', lw: 4, age: 0, maxAge: 0.45 });
      } else if (e.type === 'revive') {
        spawnParticles(e.x, e.y, '#4ade80', 18, 120);
        app.ringWaves.push({ x: e.x, y: e.y, maxR: 60, color: '#4ade80', lw: 4, age: 0, maxAge: 0.4 });
      } else if (e.type === 'coreDeliver' || e.type === 'escapeOpen') {
        triggerShake(6, 0.2);
        spawnParticles(e.x, e.y, '#38bdf8', 22, 160);
        app.ringWaves.push({ x: e.x, y: e.y, maxR: 110, color: '#34d399', lw: 5, age: 0, maxAge: 0.5 });
      } else if (e.type === 'fakeBomb') {
        triggerShake(11, 0.32);
        spawnParticles(e.x, e.y, '#1e293b', 28, 170);
        spawnParticles(e.x, e.y, '#f43f5e', 18, 150);
        app.ringWaves.push({ x: e.x, y: e.y, maxR: 140, color: '#f43f5e', lw: 6, age: 0, maxAge: 0.55 });
      } else if (e.type === 'dash') {
        spawnParticles(e.x, e.y, '#7dd3fc', 8, 70);
      } else if (e.type === 'portalWarp') {
        if (typeof e.fromX === 'number') app.ringWaves.push({ x: e.fromX, y: e.fromY, maxR: 48, color: '#22d3ee', lw: 4, age: 0, maxAge: 0.35 });
        app.ringWaves.push({ x: e.x, y: e.y, maxR: 54, color: '#f472b6', lw: 4, age: 0, maxAge: 0.38 });
      }
    }
  }

  // ======================== 8. 亮色 3D 潮玩工坊静态离屏地图缓存 ========================
  function ensureMapCache(meta) {
    const key = `m2_${tex.floor ? 1 : 0}_${tex.wall ? 1 : 0}`;
    if (app.mapCacheCanvas && app.mapCacheKey === key) return app.mapCacheCanvas;

    const off = document.createElement('canvas');
    off.width = meta.width;
    off.height = meta.height;
    const g = off.getContext('2d');
    const T = meta.tileSize;

    // 1. 铺设亮色 3D 潮玩瓷砖/积木地板
    for (let r = 0; r < meta.rows; r++) {
      for (let c = 0; c < meta.cols; c++) {
        const x = c * T, y = r * T;
        if (tex.floor) {
          const sx = (c % 4) * 40;
          const sy = (r % 4) * 40;
          g.drawImage(tex.floor, sx, sy, 40, 40, x, y, T, T);
        } else {
          g.fillStyle = (r + c) % 2 === 0 ? '#f1f5f9' : '#e2e8f0';
          g.fillRect(x, y, T, T);
        }
      }
    }

    // 2. 五大主题车间明快马卡龙分色地垫 + 地板导视印字
    for (const z of meta.zones) {
      g.save();
      g.fillStyle = z.floorTint;
      g.fillRect(z.x, z.y, z.w, z.h);
      g.strokeStyle = z.accent + '44';
      g.lineWidth = 3;
      g.setLineDash([12, 8]);
      g.strokeRect(z.x + 8, z.y + 8, z.w - 16, z.h - 16);
      g.setLineDash([]);

      // 清晰的车间地面涂鸦名称（一眼认清自己身处哪个车间！）
      g.font = '900 22px "Microsoft YaHei", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = z.accent + '36';
      g.fillText(z.name, z.x + z.w / 2, z.y + 34);
      g.restore();
    }

    // 3. 轨道电锯凹槽与黄黑警戒条纹
    for (const tr of meta.sawTracks) {
      g.save();
      g.strokeStyle = '#334155';
      g.lineWidth = 14;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(tr.x1, tr.y1);
      g.lineTo(tr.x2, tr.y2);
      g.stroke();
      g.strokeStyle = '#facc15';
      g.lineWidth = 4;
      g.setLineDash([10, 10]);
      g.beginPath();
      g.moveTo(tr.x1, tr.y1);
      g.lineTo(tr.x2, tr.y2);
      g.stroke();
      g.restore();
    }

    // 4. 刷怪闸门地板涂装
    for (const v of meta.monsterVents) {
      g.save();
      g.fillStyle = '#1e293b';
      g.beginPath();
      g.arc(v.x, v.y, 24, 0, Math.PI * 2);
      g.fill();
      g.lineWidth = 3.5;
      g.strokeStyle = '#fb7185';
      g.stroke();
      g.fillStyle = '#fda4af';
      g.font = '900 10px sans-serif';
      g.textAlign = 'center';
      g.fillText('刷怪口', v.x, v.y + 34);
      g.restore();
    }

    // 5. 2.5D 立体潮玩机械墙块落地柔和投影
    for (let r = 0; r < meta.rows; r++) {
      for (let c = 0; c < meta.cols; c++) {
        if (meta.grid[r][c] !== '#') continue;
        const x = c * T, y = r * T;
        if (r + 1 < meta.rows && meta.grid[r + 1][c] !== '#') {
          const sh = g.createLinearGradient(0, y + T, 0, y + T + 14);
          sh.addColorStop(0, 'rgba(15, 23, 42, 0.34)');
          sh.addColorStop(1, 'rgba(15, 23, 42, 0)');
          g.fillStyle = sh;
          g.fillRect(x, y + T, T, 14);
        }
        if (c + 1 < meta.cols && meta.grid[r][c + 1] !== '#') {
          const shR = g.createLinearGradient(x + T, 0, x + T + 9, 0);
          shR.addColorStop(0, 'rgba(15, 23, 42, 0.22)');
          shR.addColorStop(1, 'rgba(15, 23, 42, 0)');
          g.fillStyle = shR;
          g.fillRect(x + T, y, 9, T);
        }
      }
    }

    // 6. 3D 亮蓝黄潮玩机械积木墙块
    for (let r = 0; r < meta.rows; r++) {
      for (let c = 0; c < meta.cols; c++) {
        if (meta.grid[r][c] !== '#') continue;
        const x = c * T, y = r * T;
        if (tex.wall) {
          g.drawImage(tex.wall, x, y, T, T);
        } else {
          g.fillStyle = '#2563eb';
          g.fillRect(x, y, T, T);
          g.fillStyle = '#60a5fa';
          g.fillRect(x + 3, y + 3, T - 6, T - 10);
        }
        g.strokeStyle = 'rgba(15, 23, 42, 0.42)';
        g.lineWidth = 1.2;
        g.strokeRect(x + 0.6, y + 0.6, T - 1.2, T - 1.2);
      }
    }

    app.mapCacheCanvas = off;
    app.mapCacheKey = key;
    return off;
  }

  // ======================== 9. 60fps 主渲染与实时雷达小地图 ========================
  let lastFrame = performance.now();

  function renderLoop(now) {
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;

    if (app.screen === 'game' && app.mapMeta) {
      // 长按鼠标左键或手机射击键持续连射
      if ((app.mouseDown || app.touchShootHeld) && app.snapshot && app.snapshot.state === 'PLAYING') {
        if (now - app.lastClientShootAt >= 180) {
          app.lastClientShootAt = now;
          fireShootAction();
        }
      }
      drawWorld(dt, now / 1000);
      drawMinimap(now / 1000);
    }
    requestAnimationFrame(renderLoop);
  }

  function resolveLocalWalls(pos, meta, gateOpen) {
    const T = meta.tileSize;
    const cc = Math.floor(pos.rx / T), cr = Math.floor(pos.ry / T);
    for (let r = cr - 1; r <= cr + 1; r++) {
      if (r < 0 || r >= meta.rows) continue;
      for (let c = cc - 1; c <= cc + 1; c++) {
        if (c < 0 || c >= meta.cols || meta.grid[r][c] !== '#') continue;
        const rx = c * T, ry = r * T;
        const cx = pos.rx < rx ? rx : pos.rx > rx + T ? rx + T : pos.rx;
        const cy = pos.ry < ry ? ry : pos.ry > ry + T ? ry + T : pos.ry;
        const dx = pos.rx - cx, dy = pos.ry - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 < PLAYER_R * PLAYER_R && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          pos.rx += (dx / d) * (PLAYER_R - d);
          pos.ry += (dy / d) * (PLAYER_R - d);
        }
      }
    }
    if (!gateOpen) {
      const g = meta.laserGate;
      const cx = pos.rx < g.x ? g.x : pos.rx > g.x + g.w ? g.x + g.w : pos.rx;
      const cy = pos.ry < g.y ? g.y : pos.ry > g.y + g.h ? g.y + g.h : pos.ry;
      const dx = pos.rx - cx, dy = pos.ry - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 < PLAYER_R * PLAYER_R && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        pos.rx += (dx / d) * (PLAYER_R - d);
        pos.ry += (dy / d) * (PLAYER_R - d);
      }
    }
  }

  function drawWorld(dt, t) {
    const meta = app.mapMeta;
    const snap = app.snapshot;

    // 1. 更新玩家客户端预测与平滑插值
    let focusX = app.camX, focusY = app.camY;
    if (snap) {
      const remoteK = 1 - Math.exp(-18 * dt);
      for (const p of snap.players) {
        if (!p.visible && !p.isSelf) continue;
        let rp = app.renderPlayers.get(p.id);
        if (!rp) {
          rp = { rx: p.x, ry: p.y, rAim: p.aimAngle };
          app.renderPlayers.set(p.id, rp);
        } else if (p.isSelf && !p.downed && !p.eliminated && !p.escaped && !p.dashing) {
          const mag = Math.hypot(app.curInputX, app.curInputY);
          if (mag > 0.01) {
            let spd = BASE_SPEED;
            if (p.carryingCore) spd *= CARRY_SPEED_MULT;
            if (p.overdrive) spd *= OVERDRIVE_SPEED_MULT;
            rp.rx += app.curInputX * spd * dt;
            rp.ry += app.curInputY * spd * dt;
            resolveLocalWalls(rp, meta, snap.gateOpen);
          }
          const err = Math.hypot(p.x - rp.rx, p.y - rp.ry);
          if (err > 120) { rp.rx = p.x; rp.ry = p.y; }
          else if (mag <= 0.01) {
            const sk = 1 - Math.exp(-14 * dt);
            rp.rx += (p.x - rp.rx) * sk;
            rp.ry += (p.y - rp.ry) * sk;
          } else if (err > 36) {
            const sk = 1 - Math.exp(-4 * dt);
            rp.rx += (p.x - rp.rx) * sk;
            rp.ry += (p.y - rp.ry) * sk;
          }
          rp.rAim = app.aimAngle;
        } else {
          const since = Math.min(0.14, Math.max(0, (performance.now() - app.lastSnapAt) / 1000));
          const tx = p.x + (p.vx || 0) * since;
          const ty = p.y + (p.vy || 0) * since;
          if (Math.hypot(tx - rp.rx, ty - rp.ry) > 130) { rp.rx = tx; rp.ry = ty; }
          else {
            rp.rx += (tx - rp.rx) * remoteK;
            rp.ry += (ty - rp.ry) * remoteK;
          }
          rp.rAim = p.aimAngle;
        }

        if (p.isSelf && !p.eliminated && !p.escaped) {
          focusX = rp.rx;
          focusY = rp.ry;
        }
      }
    }

    // 相机平滑跟随 + 边界钳制
    const camK = 1 - Math.exp(-9 * dt);
    app.camX += (focusX - app.camX) * camK;
    app.camY += (focusY - app.camY) * camK;

    const halfW = app.viewW / (2 * app.zoom);
    const halfH = app.viewH / (2 * app.zoom);
    const clampedCamX = meta.width > halfW * 2 ? Math.max(halfW, Math.min(meta.width - halfW, app.camX)) : meta.width / 2;
    const clampedCamY = meta.height > halfH * 2 ? Math.max(halfH, Math.min(meta.height - halfH, app.camY)) : meta.height / 2;

    // 屏幕微震
    let sx = 0, sy = 0;
    if (app.shakeTime > 0) {
      app.shakeTime = Math.max(0, app.shakeTime - dt);
      const decay = Math.min(1, app.shakeTime * 5);
      sx = (Math.random() - 0.5) * 2 * app.shakeMag * decay;
      sy = (Math.random() - 0.5) * 2 * app.shakeMag * decay;
      if (app.shakeTime <= 0) app.shakeMag = 0;
    }

    // 清空背景并切入世界坐标系
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, app.viewW, app.viewH);

    ctx.save();
    ctx.translate(app.viewW / 2 + sx, app.viewH / 2 + sy);
    ctx.scale(app.zoom, app.zoom);
    ctx.translate(-clampedCamX, -clampedCamY);

    // 2. 绘制离屏静态亮色潮玩大地图
    ctx.drawImage(ensureMapCache(meta), 0, 0);

    // 3. 绘制所有动态工坊机关与地标
    drawLandmarks(meta, snap, t);

    if (snap) {
      // 4. 补给箱、能量核心、轨道电锯
      drawSuppliesAndCores(snap, t);
      drawSaws(snap.saws);

      // 5. 机械怪潮
      for (const m of snap.monsters) drawMonster(m, t);

      // 6. 玩家潮玩机甲角色
      for (const p of snap.players) {
        if (!p.visible && !p.isSelf) continue;
        if (p.eliminated || p.escaped) continue;
        const rp = app.renderPlayers.get(p.id) || { rx: p.x, ry: p.y, rAim: p.aimAngle };
        drawToyPlayer(p, rp, t);
      }

      // 7. 发光脉冲子弹
      for (const b of snap.bullets) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.isMonster ? 7.5 : 6, 0, Math.PI * 2);
        ctx.fillStyle = b.color;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.restore();
      }
    }

    // 8. 粒子、冲击波与飘字
    drawEffects(dt);

    ctx.restore();

    // 9. 全厂停电动态手电筒光照遮罩（在屏幕空间绘制，性能丝滑 60fps！）
    if (snap && snap.blackout) {
      const me = snap.players.find(p => p.isSelf);
      if (me && !me.eliminated && !me.escaped) {
        const rp = app.renderPlayers.get(me.id) || { rx: me.x, ry: me.y, rAim: app.aimAngle };
        const px = app.viewW / 2 + (rp.rx - clampedCamX) * app.zoom;
        const py = app.viewH / 2 + (rp.ry - clampedCamY) * app.zoom;
        const isSab = snap.self.role === 'SABOTEUR';
        const rad = (isSab ? 390 : 215) * app.zoom;
        drawBlackoutMask(px, py, rp.rAim, rad, isSab);
      }
    }
  }

  function drawLandmarks(meta, snap, t) {
    const energy = snap ? snap.reactorEnergy : 0;
    const escapeOpen = snap ? snap.escapeOpen : false;
    const gateOpen = snap ? snap.gateOpen : false;
    const blackout = snap ? snap.blackout : false;

    // 1. 工坊医疗站 (绿色治愈圆环)
    const med = meta.medStation;
    ctx.save();
    ctx.beginPath();
    ctx.arc(med.x, med.y, med.radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(52, 211, 153, 0.22)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#10b981';
    ctx.stroke();
    ctx.fillStyle = '#059669';
    ctx.fillRect(med.x - 14, med.y - 5, 28, 10);
    ctx.fillRect(med.x - 5, med.y - 14, 10, 28);
    ctx.font = '900 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#065f46';
    ctx.fillText('医疗站 +HP', med.x, med.y + med.radius + 13);
    ctx.restore();

    // 2. 双向彩虹传送管 (A <-> B)
    for (const pt of meta.portals) {
      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(t * 2.8);
      ctx.beginPath();
      ctx.arc(0, 0, pt.radius, 0, Math.PI * 2);
      ctx.fillStyle = pt.color + '33';
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.setLineDash([9, 6]);
      ctx.strokeStyle = pt.color;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(0, 0, 10 + Math.sin(t * 7) * 2, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.font = '900 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0f172a';
      ctx.fillText(`传送${pt.label}`, pt.x, pt.y + pt.radius + 13);
      ctx.restore();
    }

    // 3. 西北激光安全门 + 黄色联动地板开关
    const g = meta.laserGate;
    ctx.save();
    // 联动踏板开关
    ctx.beginPath();
    ctx.arc(g.switchX, g.switchY, g.switchRadius, 0, Math.PI * 2);
    ctx.fillStyle = gateOpen ? '#4ade80' : '#facc15';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();
    ctx.font = '900 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0f172a';
    ctx.fillText(gateOpen ? '门已开!' : '踩住开门', g.switchX, g.switchY + 4);

    // 激光门本体
    if (!gateOpen) {
      ctx.fillStyle = 'rgba(244, 63, 94, 0.28)';
      ctx.fillRect(g.x + 6, g.y, g.w - 12, g.h);
      const pulse = 0.7 + 0.3 * Math.sin(t * 14);
      ctx.strokeStyle = `rgba(244, 63, 94, ${pulse})`;
      ctx.lineWidth = 4;
      for (const ox of [12, 20, 28]) {
        ctx.beginPath();
        ctx.moveTo(g.x + ox, g.y + 2);
        ctx.lineTo(g.x + ox, g.y + g.h - 2);
        ctx.stroke();
      }
    } else {
      ctx.strokeStyle = 'rgba(34, 197, 94, 0.55)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.strokeRect(g.x + 4, g.y + 2, g.w - 8, g.h - 4);
      ctx.setLineDash([]);
    }
    ctx.restore();

    // 4. 东南总电闸 (停电时剧烈黄红闪烁提醒！)
    const ps = meta.powerSwitch;
    ctx.save();
    if (blackout) {
      const r = 34 + Math.sin(t * 10) * 6;
      ctx.beginPath();
      ctx.arc(ps.x, ps.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(ps.x - 20, ps.y - 20, 40, 40, 10) : ctx.rect(ps.x - 20, ps.y - 20, 40, 40);
    ctx.fillStyle = blackout ? '#facc15' : '#334155';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();
    ctx.font = '18px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⚡', ps.x, ps.y + 1);
    ctx.font = '900 11px sans-serif';
    ctx.fillStyle = blackout ? '#fef08a' : '#0f172a';
    ctx.fillText(blackout ? '按E拉闸修电!' : '全厂总电闸', ps.x, ps.y + 32);
    ctx.restore();

    // 5. 逃生舱门 (100% 能量后金色开启！)
    const pod = meta.escapePod;
    ctx.save();
    ctx.beginPath();
    ctx.arc(pod.x, pod.y, pod.radius, 0, Math.PI * 2);
    ctx.fillStyle = escapeOpen ? 'rgba(52, 211, 153, 0.45)' : 'rgba(148, 163, 184, 0.28)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = escapeOpen ? '#10b981' : '#64748b';
    ctx.stroke();
    if (escapeOpen) {
      ctx.beginPath();
      ctx.arc(pod.x, pod.y, pod.radius + 8 + Math.sin(t * 8) * 4, 0, Math.PI * 2);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    ctx.font = '900 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0f172a';
    ctx.fillText(escapeOpen ? '🚀 逃生舱已开!' : '🔒 逃生舱 (需100%)', pod.x, pod.y + 4);
    ctx.restore();

    // 6. 中央巨型玩具反应堆（旋转齿轮 + 充能进度发光环）
    const rc = meta.reactor;
    ctx.save();
    ctx.beginPath();
    ctx.arc(rc.x, rc.y, rc.radius + 10, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(rc.x, rc.y, rc.radius, 0, Math.PI * 2);
    ctx.fillStyle = '#1e293b';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();

    // 充能进度发光环
    if (energy > 0) {
      ctx.beginPath();
      ctx.arc(rc.x, rc.y, rc.radius - 7, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * energy) / 100);
      ctx.strokeStyle = energy >= 100 ? '#4ade80' : '#38bdf8';
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // 中央旋转核心标志
    ctx.save();
    ctx.translate(rc.x, rc.y);
    ctx.rotate(t * (1 + energy / 40));
    ctx.fillStyle = energy >= 100 ? '#4ade80' : '#facc15';
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      ctx.fillRect(-4, -18, 8, 10);
    }
    ctx.restore();

    ctx.font = '900 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${energy}%`, rc.x, rc.y + 1);
    ctx.restore();

    // 7. 紧急拍铃台 (亮红街机大按钮)
    const mb = meta.meetingBell;
    ctx.save();
    ctx.beginPath();
    ctx.arc(mb.x, mb.y, mb.radius + 4, 0, Math.PI * 2);
    ctx.fillStyle = '#facc15';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(mb.x, mb.y, mb.radius - 4, 0, Math.PI * 2);
    ctx.fillStyle = '#ef4444';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();

    ctx.font = '900 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0f172a';
    ctx.fillText('🚨 拍铃开会 (E)', mb.x, mb.y + mb.radius + 16);
    ctx.restore();
  }

  function drawSuppliesAndCores(snap, t) {
    // 随机战术补给箱
    for (const s of snap.supplies) {
      const bob = Math.sin(t * 4 + s.x) * 2.5;
      ctx.save();
      ctx.translate(s.x, s.y + bob);
      const col = s.type === 'HEAL' ? '#22c55e' : s.type === 'OVERDRIVE' ? '#facc15' : '#38bdf8';
      const ico = s.type === 'HEAL' ? '➕' : s.type === 'OVERDRIVE' ? '⚡' : '🛡️';
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(-14, -14, 28, 28, 7) : ctx.rect(-14, -14, 28, 28);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ico, 0, 1);
      ctx.restore();
    }

    // 能量核心（地上的未扛起核心）
    for (const c of snap.cores) {
      if (c.carrierId) continue;
      const bob = Math.sin(t * 4.5 + c.x * 0.05) * 3;
      ctx.save();
      ctx.translate(c.x, c.y + bob);
      const glow = ctx.createRadialGradient(0, 0, 3, 0, 0, 24);
      glow.addColorStop(0, c.isFake ? 'rgba(244, 63, 94, 0.7)' : 'rgba(56, 189, 248, 0.72)');
      glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, 24, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(-11, -14, 22, 28, 6) : ctx.rect(-11, -14, 22, 28);
      ctx.fillStyle = c.isFake ? '#f43f5e' : '#38bdf8';
      ctx.fill();
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(-7, -4, 14, 8);
      ctx.font = '900 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0f172a';
      ctx.fillText(c.isFake ? '假核' : '能量核', 0, -19);
      ctx.restore();
    }
  }

  function drawSaws(saws) {
    for (const s of saws) {
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.angle);
      ctx.beginPath();
      const teeth = 10;
      for (let i = 0; i < teeth * 2; i++) {
        const r = i % 2 === 0 ? 22 : 14;
        const a = (i * Math.PI) / teeth;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, Math.PI * 2);
      ctx.fillStyle = '#ef4444';
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawMonster(m, t) {
    ctx.save();
    ctx.translate(m.x, m.y);

    // 地面柔影
    ctx.beginPath();
    ctx.ellipse(0, 14, 15, 6, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.3)';
    ctx.fill();

    // 圆锯冲锋机蓄力红色冲撞预警线
    if (m.warming) {
      ctx.save();
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.85)';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(m.angle) * 180, Math.sin(m.angle) * 180);
      ctx.stroke();
      ctx.restore();
    }

    if (m.type === 'SPIDER') {
      // 发条机械蜘蛛：摆动 6 腿 + 紫红潮玩外壳 + 发光独眼
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3;
      for (const s of [-1, 1]) {
        for (let k = -1; k <= 1; k++) {
          const wag = Math.sin(t * 18 + k * 2 + s) * 3;
          ctx.beginPath();
          ctx.moveTo(s * 8, k * 5);
          ctx.lineTo(s * 19, k * 8 + wag);
          ctx.stroke();
        }
      }
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.fillStyle = m.hit ? '#ffffff' : '#7c3aed';
      ctx.fill();
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
      // 红光独眼
      ctx.beginPath();
      ctx.arc(Math.cos(m.angle) * 5, Math.sin(m.angle) * 5, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#facc15';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(Math.cos(m.angle) * 6, Math.sin(m.angle) * 6, 2, 0, Math.PI * 2);
      ctx.fillStyle = '#dc2626';
      ctx.fill();
    } else if (m.type === 'ROLLER') {
      // 圆锯冲锋机：亮橙重装旋转齿盘
      ctx.save();
      ctx.rotate(t * (m.warming ? 20 : 8));
      ctx.beginPath();
      for (let i = 0; i < 16; i++) {
        const r = i % 2 === 0 ? 20 : 15;
        const a = (i * Math.PI) / 8;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fillStyle = m.hit ? '#ffffff' : '#f97316';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#fef08a';
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.4;
      ctx.stroke();
    } else {
      // 激光炮台怪：钢蓝圆顶 + 炮管
      ctx.save();
      ctx.rotate(m.angle);
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.4;
      ctx.fillRect(6, -5, 16, 10);
      ctx.strokeRect(6, -5, 16, 10);
      ctx.restore();
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.fillStyle = m.hit ? '#ffffff' : '#0ea5e9';
      ctx.fill();
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 6, 0, Math.PI * 2);
      ctx.fillStyle = '#fb923c';
      ctx.fill();
    }

    // 怪物头顶迷你血条
    if (m.hp < m.maxHp) {
      const bw = 28;
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(-bw / 2, -24, bw, 5);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(-bw / 2 + 1, -23, (bw - 2) * Math.max(0, m.hp / m.maxHp), 3);
    }

    ctx.restore();
  }

  function drawToyPlayer(p, rp, t) {
    const x = rp.rx, y = rp.ry;
    ctx.save();

    // 本人脚下定位光环
    if (p.isSelf) {
      ctx.beginPath();
      ctx.arc(x, y, PLAYER_R + 7, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(2, 132, 199, 0.72)';
      ctx.lineWidth = 2.2;
      ctx.setLineDash([5, 4]);
      ctx.lineDashOffset = -t * 22;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 护盾透明蓝光气泡
    if (p.shield > 0) {
      ctx.beginPath();
      ctx.arc(x, y, PLAYER_R + 5, 0, Math.PI * 2);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // 倒地求救状态：红色脉冲求救圈 + 1.8s 救援进度圆弧
    if (p.downed) {
      const pr = 22 + Math.sin(t * 9) * 4;
      ctx.beginPath();
      ctx.arc(x, y, pr, 0, Math.PI * 2);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 3;
      ctx.stroke();

      if (p.revivePct > 0) {
        ctx.beginPath();
        ctx.arc(x, y, 27, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p.revivePct);
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 5.5;
        ctx.stroke();
      }
    }

    // 落地阴影
    ctx.beginPath();
    ctx.ellipse(x, y + PLAYER_R + 2, 14, 5.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.36)';
    ctx.fill();

    // 潮玩机甲小人身体（厚实黑描边 + 亮泽高光）
    const moving = Math.hypot(p.vx || 0, p.vy || 0) > 20 || (p.isSelf && Math.hypot(app.curInputX, app.curInputY) > 0.1);
    const hop = moving && !p.downed ? -Math.abs(Math.sin(t * 16)) * 3 : 0;

    ctx.save();
    ctx.translate(x, y + hop);
    if (p.downed) ctx.rotate(Math.PI / 2.2);

    ctx.beginPath();
    ctx.arc(0, 0, PLAYER_R, 0, Math.PI * 2);
    ctx.fillStyle = p.avatarColor;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();

    // 顶部糖果光泽
    ctx.beginPath();
    ctx.ellipse(-4, -6, 5.5, 2.5, -0.4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
    ctx.fill();

    // 可爱机械护目镜眼睛
    const fx = Math.cos(rp.rAim), fy = Math.sin(rp.rAim);
    const px = -fy, py = fx;
    for (const s of [-1, 1]) {
      const ex = fx * 4.5 + px * s * 4.5;
      const ey = fy * 4.5 + py * s * 4.5;
      ctx.beginPath();
      ctx.arc(ex, ey, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ex + fx * 1.2, ey + fy * 1.2, 1.9, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
    }

    // 手持脉冲枪（没倒地且没扛核心时显示！）
    if (!p.downed && !p.carryingCore) {
      ctx.save();
      ctx.rotate(rp.rAim);
      ctx.fillStyle = p.overdrive ? '#facc15' : '#e2e8f0';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.2;
      ctx.fillRect(10, -4, 13, 8);
      ctx.strokeRect(10, -4, 13, 8);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(20, -2.5, 4, 5);
      ctx.restore();
    }
    ctx.restore();

    // 头顶扛着发光能量核心
    if (p.carryingCore && !p.downed) {
      ctx.save();
      ctx.translate(x, y + hop - 22);
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(-9, -11, 18, 22, 5) : ctx.rect(-9, -11, 18, 22);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(-5, -3, 10, 6);
      ctx.restore();
    }

    // 头顶血条 + 名字（仅内鬼能看到同伴红色标牌）
    const topY = p.carryingCore ? y - 40 : y - 24;
    if (p.hp < p.maxHp && !p.downed) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(x - 16, topY - 12, 32, 5);
      ctx.fillStyle = p.hp <= 35 ? '#ef4444' : '#22c55e';
      ctx.fillRect(x - 15, topY - 11, 30 * (p.hp / p.maxHp), 3);
    }

    ctx.font = '900 11.5px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3.2;
    const label = p.downed ? `🆘 ${p.name} (${p.bleedoutLeft}s)` : p.name;
    ctx.strokeText(label, x, topY);
    ctx.fillStyle = p.downed ? '#dc2626' : p.isFellowSaboteur ? '#e11d48' : '#0f172a';
    ctx.fillText(label, x, topY);

    // 漫画喊话气泡
    if (p.chatText) {
      ctx.save();
      ctx.font = '900 12px "Microsoft YaHei", sans-serif';
      const tw = ctx.measureText(p.chatText).width + 18;
      const bx = x - tw / 2;
      const by = topY - 38;
      ctx.fillStyle = p.chatTone === 'sos' ? '#ffe4e6' : p.chatTone === 'accuse' || p.chatTone === 'sus' ? '#fef08a' : '#ffffff';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(bx, by, tw, 24, 10) : ctx.rect(bx, by, tw, 24);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.chatText, x, by + 12.5);
      ctx.restore();
    }

    ctx.restore();
  }

  function drawEffects(dt) {
    for (let i = app.ringWaves.length - 1; i >= 0; i--) {
      const rw = app.ringWaves[i];
      rw.age += dt;
      if (rw.age >= rw.maxAge) { app.ringWaves.splice(i, 1); continue; }
      const k = rw.age / rw.maxAge;
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = rw.color;
      ctx.lineWidth = rw.lw * (1 - k * 0.5);
      ctx.beginPath();
      ctx.arc(rw.x, rw.y, 12 + (rw.maxR - 12) * k, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (let i = app.particles.length - 1; i >= 0; i--) {
      const pt = app.particles[i];
      pt.age += dt;
      if (pt.age >= pt.maxAge) { app.particles.splice(i, 1); continue; }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      ctx.save();
      ctx.globalAlpha = 1 - pt.age / pt.maxAge;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (let i = app.floatTexts.length - 1; i >= 0; i--) {
      const ft = app.floatTexts[i];
      ft.age += dt;
      if (ft.age >= ft.maxAge) { app.floatTexts.splice(i, 1); continue; }
      const k = ft.age / ft.maxAge;
      ctx.save();
      ctx.globalAlpha = 1 - k * k;
      ctx.font = '900 13.5px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 3.2;
      ctx.strokeText(ft.text, ft.x, ft.y - k * 30);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y - k * 30);
      ctx.restore();
    }
  }

  function drawBlackoutMask(px, py, aimAngle, radius, isSab) {
    if (!app.lightCanvas) app.lightCanvas = document.createElement('canvas');
    const lc = app.lightCanvas;
    if (lc.width !== Math.ceil(app.viewW) || lc.height !== Math.ceil(app.viewH)) {
      lc.width = Math.max(1, Math.ceil(app.viewW));
      lc.height = Math.max(1, Math.ceil(app.viewH));
    }
    const lctx = lc.getContext('2d');
    lctx.clearRect(0, 0, lc.width, lc.height);
    lctx.fillStyle = isSab ? 'rgba(30, 8, 28, 0.72)' : 'rgba(6, 10, 26, 0.93)';
    lctx.fillRect(0, 0, lc.width, lc.height);

    lctx.globalCompositeOperation = 'destination-out';
    // 身体周围基础光圈
    const g1 = lctx.createRadialGradient(px, py, radius * 0.25, px, py, radius);
    g1.addColorStop(0, 'rgba(0,0,0,1)');
    g1.addColorStop(0.75, 'rgba(0,0,0,0.85)');
    g1.addColorStop(1, 'rgba(0,0,0,0)');
    lctx.fillStyle = g1;
    lctx.beginPath();
    lctx.arc(px, py, radius, 0, Math.PI * 2);
    lctx.fill();

    // 指向前方手电筒远光锥
    const coneR = radius * 1.45;
    const g2 = lctx.createRadialGradient(px, py, 10, px, py, coneR);
    g2.addColorStop(0, 'rgba(0,0,0,0.95)');
    g2.addColorStop(1, 'rgba(0,0,0,0)');
    lctx.fillStyle = g2;
    lctx.beginPath();
    lctx.moveTo(px, py);
    lctx.arc(px, py, coneR, aimAngle - 0.45, aimAngle + 0.45);
    lctx.closePath();
    lctx.fill();

    lctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(lc, 0, 0);
  }

  function drawMinimap(t) {
    if (!miniCtx || !app.mapMeta) return;
    const m = app.mapMeta;
    const snap = app.snapshot;
    const W = miniCanvas.width, H = miniCanvas.height;
    const sx = W / m.width, sy = H / m.height;

    miniCtx.fillStyle = '#0f172a';
    miniCtx.fillRect(0, 0, W, H);

    for (const z of m.zones) {
      miniCtx.fillStyle = z.accent + '44';
      miniCtx.fillRect(z.x * sx, z.y * sy, z.w * sx, z.h * sy);
    }

    // 墙壁缩略
    miniCtx.fillStyle = '#334155';
    for (let r = 0; r < m.rows; r++) {
      for (let c = 0; c < m.cols; c++) {
        if (m.grid[r][c] === '#') {
          miniCtx.fillRect(c * m.tileSize * sx, r * m.tileSize * sy, Math.ceil(m.tileSize * sx), Math.ceil(m.tileSize * sy));
        }
      }
    }

    // 中央反应堆
    miniCtx.fillStyle = '#38bdf8';
    miniCtx.beginPath();
    miniCtx.arc(m.reactor.x * sx, m.reactor.y * sy, 4.5, 0, Math.PI * 2);
    miniCtx.fill();

    if (!snap) return;

    // 能量核心金点
    miniCtx.fillStyle = '#facc15';
    for (const c of snap.cores) {
      if (c.carrierId) continue;
      miniCtx.fillRect(c.x * sx - 2, c.y * sy - 2, 4, 4);
    }

    // 停电闪烁提示东南电闸
    if (snap.blackout && Math.sin(t * 10) > 0) {
      miniCtx.fillStyle = '#facc15';
      miniCtx.beginPath();
      miniCtx.arc(m.powerSwitch.x * sx, m.powerSwitch.y * sy, 5, 0, Math.PI * 2);
      miniCtx.fill();
    }

    // 逃生舱开启绿光
    if (snap.escapeOpen) {
      miniCtx.fillStyle = '#4ade80';
      miniCtx.beginPath();
      miniCtx.arc(m.escapePod.x * sx, m.escapePod.y * sy, 5, 0, Math.PI * 2);
      miniCtx.fill();
    }

    // 玩家圆点（倒地闪烁红圈，本人白边亮青点）
    for (const p of snap.players) {
      if (p.eliminated || p.escaped) continue;
      if (!p.visible && !p.isSelf && !p.downed) continue;
      const mx = p.x * sx, my = p.y * sy;
      if (p.downed) {
        miniCtx.strokeStyle = '#ef4444';
        miniCtx.lineWidth = 2;
        miniCtx.beginPath();
        miniCtx.arc(mx, my, 4 + Math.sin(t * 10) * 1.5, 0, Math.PI * 2);
        miniCtx.stroke();
      }
      miniCtx.fillStyle = p.isSelf ? '#ffffff' : p.avatarColor;
      miniCtx.beginPath();
      miniCtx.arc(mx, my, p.isSelf ? 3.5 : 2.6, 0, Math.PI * 2);
      miniCtx.fill();
    }
  }

  // ======================== 10. 键鼠瞄准射击 + 触屏自动索敌操作 ========================
  function computeAndSendInput() {
    let dx = 0, dy = 0;
    if (app.joyActive) {
      dx = app.joyDx;
      dy = app.joyDy;
    } else {
      const k = app.keys;
      if (k.has('KeyW') || k.has('ArrowUp')) dy -= 1;
      if (k.has('KeyS') || k.has('ArrowDown')) dy += 1;
      if (k.has('KeyA') || k.has('ArrowLeft')) dx -= 1;
      if (k.has('KeyD') || k.has('ArrowRight')) dx += 1;
      const len = Math.hypot(dx, dy);
      if (len > 1) { dx /= len; dy /= len; }
    }
    app.curInputX = dx;
    app.curInputY = dy;
    if (app.joyActive && Math.hypot(dx, dy) > 0.15) {
      app.aimAngle = Math.atan2(dy, dx);
    }

    const qx = Math.round(dx * 50) / 50;
    const qy = Math.round(dy * 50) / 50;
    const qa = Math.round(app.aimAngle * 20) / 20;
    const diff = Math.hypot(qx - app.lastSentDx, qy - app.lastSentDy);
    const aimDiff = Math.abs(qa - app.lastSentAim);
    if (diff < 0.02 && aimDiff < 0.08 && (qx !== 0 || qy !== 0 || (app.lastSentDx === 0 && app.lastSentDy === 0))) return;

    const now = performance.now();
    const isStartStop = (qx === 0 && qy === 0 && (app.lastSentDx !== 0 || app.lastSentDy !== 0)) ||
      (app.lastSentDx === 0 && app.lastSentDy === 0 && (qx !== 0 || qy !== 0));

    const flush = () => {
      if (app.pendingInputTimer) { clearTimeout(app.pendingInputTimer); app.pendingInputTimer = null; }
      app.lastSentDx = Math.round(app.curInputX * 50) / 50;
      app.lastSentDy = Math.round(app.curInputY * 50) / 50;
      app.lastSentAim = Math.round(app.aimAngle * 20) / 20;
      app.lastInputSentAt = performance.now();
      socket.emit('playerInput', { dx: app.lastSentDx, dy: app.lastSentDy, aim: app.lastSentAim });
    };

    if (isStartStop || diff > 0.35 || now - app.lastInputSentAt >= 50) flush();
    else if (!app.pendingInputTimer) app.pendingInputTimer = setTimeout(flush, 50 - (now - app.lastInputSentAt));
  }

  function pickAutoAimAngle() {
    const snap = app.snapshot;
    if (!snap) return app.aimAngle;
    const me = snap.players.find(p => p.isSelf);
    if (!me) return app.aimAngle;

    let bestAngle = app.aimAngle;
    let bestD = 360;
    for (const m of snap.monsters) {
      const d = Math.hypot(m.x - me.x, m.y - me.y);
      if (d < bestD) { bestD = d; bestAngle = Math.atan2(m.y - me.y, m.x - me.x); }
    }
    // 停电时内鬼自动索敌也可优先锁定附近好人
    if (snap.blackout && snap.self.role === 'SABOTEUR') {
      for (const p of snap.players) {
        if (p.isSelf || !p.visible || p.downed || p.eliminated || p.isFellowSaboteur) continue;
        const d = Math.hypot(p.x - me.x, p.y - me.y);
        if (d < bestD) { bestD = d; bestAngle = Math.atan2(p.y - me.y, p.x - me.x); }
      }
    }
    return bestAngle;
  }

  function fireShootAction(useAutoAim = false) {
    sfx.ensure();
    const ang = useAutoAim || app.touchShootHeld ? pickAutoAimAngle() : app.aimAngle;
    app.aimAngle = ang;
    socket.emit('playerAction', { type: 'shoot', aim: ang });
  }

  // 鼠标瞄准与左键开枪
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || app.screen !== 'game') return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const me = app.snapshot && app.snapshot.players.find(p => p.isSelf);
    if (me && app.mapMeta) {
      const rp = app.renderPlayers.get(me.id) || { rx: me.x, ry: me.y };
      const halfW = app.viewW / (2 * app.zoom);
      const halfH = app.viewH / (2 * app.zoom);
      const cx = app.mapMeta.width > halfW * 2 ? Math.max(halfW, Math.min(app.mapMeta.width - halfW, app.camX)) : app.mapMeta.width / 2;
      const cy = app.mapMeta.height > halfH * 2 ? Math.max(halfH, Math.min(app.mapMeta.height - halfH, app.camY)) : app.mapMeta.height / 2;
      const worldX = cx + (mx - app.viewW / 2) / app.zoom;
      const worldY = cy + (my - app.viewH / 2) / app.zoom;
      app.aimAngle = Math.atan2(worldY - rp.ry, worldX - rp.rx);
    }
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || app.screen !== 'game') return;
    app.mouseDown = true;
    app.lastClientShootAt = performance.now();
    fireShootAction(false);
  });
  window.addEventListener('pointerup', () => { app.mouseDown = false; });

  // 键盘事件
  window.addEventListener('keydown', (e) => {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    sfx.ensure();

    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
      app.keys.add(e.code);
      computeAndSendInput();
    } else if (e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      e.preventDefault();
      if (!e.repeat) socket.emit('playerAction', { type: 'dash' });
    } else if (e.code === 'KeyE') {
      e.preventDefault();
      if (!e.repeat) socket.emit('playerAction', { type: 'interact' });
    } else if (e.code === 'KeyR') {
      e.preventDefault();
      if (!e.repeat) socket.emit('playerAction', { type: 'report' });
    } else if (e.code === 'KeyQ') {
      if (!e.repeat) socket.emit('playerAction', { type: 'sabotage', kind: 'BLACKOUT' });
    } else if (e.code === 'KeyF') {
      if (!e.repeat) socket.emit('playerAction', { type: 'sabotage', kind: 'FAKE_CORE' });
    } else if (e.code === 'KeyC') {
      if (!e.repeat) socket.emit('playerAction', { type: 'sabotage', kind: 'HORDE' });
    } else if (['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6'].includes(e.code)) {
      socket.emit('playerAction', { type: 'quickChat', key: e.code.replace('Digit', '') });
    }
  });

  window.addEventListener('keyup', (e) => {
    if (app.keys.delete(e.code)) computeAndSendInput();
  });

  window.addEventListener('blur', () => {
    app.keys.clear();
    app.mouseDown = false;
    app.touchShootHeld = false;
    resetJoystick();
    computeAndSendInput();
  });

  // 手机 360° 虚拟摇杆（自动适配 90° 横屏旋转）
  const joyZone = $('joystick-zone');
  const joyBase = $('joystick-base');
  const joyStick = $('joystick-stick');

  function updateJoystick(clientX, clientY) {
    const rect = joyBase.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.36;

    let dx, dy;
    if (app.isRotatedLandscape) {
      dx = clientY - cy;
      dy = -(clientX - cx);
    } else {
      dx = clientX - cx;
      dy = clientY - cy;
    }
    const dist = Math.hypot(dx, dy);
    let clx = dx, cly = dy;
    if (dist > maxR) { clx = (dx / dist) * maxR; cly = (dy / dist) * maxR; }
    joyStick.style.transform = `translate(${clx.toFixed(1)}px, ${cly.toFixed(1)}px)`;

    if (dist < 5) { app.joyDx = 0; app.joyDy = 0; }
    else {
      const norm = Math.min(1, dist / maxR);
      app.joyDx = (dx / dist) * norm;
      app.joyDy = (dy / dist) * norm;
    }
    computeAndSendInput();
  }

  function resetJoystick() {
    app.joyActive = false;
    app.joyPointerId = null;
    app.joyDx = 0;
    app.joyDy = 0;
    joyStick.style.transform = 'translate(0px, 0px)';
    computeAndSendInput();
  }

  joyZone.addEventListener('pointerdown', (e) => {
    e.preventDefault(); sfx.ensure();
    app.joyActive = true; app.joyPointerId = e.pointerId;
    try { joyZone.setPointerCapture(e.pointerId); } catch (_) {}
    updateJoystick(e.clientX, e.clientY);
  });
  joyZone.addEventListener('pointermove', (e) => {
    if (app.joyActive && e.pointerId === app.joyPointerId) { e.preventDefault(); updateJoystick(e.clientX, e.clientY); }
  });
  joyZone.addEventListener('pointerup', (e) => { if (e.pointerId === app.joyPointerId) resetJoystick(); });
  joyZone.addEventListener('pointercancel', (e) => { if (e.pointerId === app.joyPointerId) resetJoystick(); });

  // 触屏动作键
  const bindTap = (id, fn) => {
    const el = $(id);
    if (!el) return;
    let last = 0;
    const run = (e) => {
      if (e.cancelable) e.preventDefault();
      const now = performance.now();
      if (now - last < 120) return;
      last = now;
      sfx.ensure();
      fn();
    };
    el.addEventListener('pointerdown', run);
    el.addEventListener('click', run);
  };

  $('btn-touch-shoot').addEventListener('pointerdown', (e) => {
    e.preventDefault(); sfx.ensure();
    app.touchShootHeld = true;
    app.lastClientShootAt = performance.now();
    fireShootAction(true);
  });
  const stopTouchShoot = () => { app.touchShootHeld = false; };
  $('btn-touch-shoot').addEventListener('pointerup', stopTouchShoot);
  $('btn-touch-shoot').addEventListener('pointercancel', stopTouchShoot);
  $('btn-touch-shoot').addEventListener('pointerleave', stopTouchShoot);

  bindTap('btn-touch-dash', () => socket.emit('playerAction', { type: 'dash' }));
  bindTap('btn-touch-interact', () => socket.emit('playerAction', { type: 'interact' }));
  bindTap('btn-touch-report', () => socket.emit('playerAction', { type: 'report' }));

  $('pc-btn-dash').addEventListener('click', () => socket.emit('playerAction', { type: 'dash' }));
  $('pc-btn-interact').addEventListener('click', () => socket.emit('playerAction', { type: 'interact' }));
  $('pc-btn-report').addEventListener('click', () => socket.emit('playerAction', { type: 'report' }));

  document.querySelectorAll('.sab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      sfx.ensure();
      socket.emit('playerAction', { type: 'sabotage', kind: btn.dataset.sab });
    });
  });

  document.querySelectorAll('.qchat-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      sfx.ensure();
      socket.emit('playerAction', { type: 'quickChat', key: btn.dataset.chat });
      $('quick-chat-bar').classList.remove('mobile-open');
    });
  });

  $('btn-mobile-chat-toggle').addEventListener('click', () => {
    $('quick-chat-bar').classList.toggle('mobile-open');
  });

  // ======================== 11. 入口、大厅与会议按钮绑定 ========================
  const guideOverlay = $('overlay-guide');
  $('btn-open-guide').addEventListener('click', () => { sfx.ensure(); guideOverlay.classList.remove('hidden'); });
  $('btn-close-guide').addEventListener('click', () => guideOverlay.classList.add('hidden'));
  guideOverlay.addEventListener('click', (e) => { if (e.target === guideOverlay) guideOverlay.classList.add('hidden'); });

  $('dismiss-orient-btn').addEventListener('click', () => $('orientation-tip').classList.add('dismissed'));

  $('btn-fullscreen-land').addEventListener('click', async () => {
    sfx.ensure();
    const isPortraitPhone = window.innerWidth <= 900 && window.innerHeight > window.innerWidth;
    if (isPortraitPhone) {
      let locked = false;
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        try {
          await document.documentElement.requestFullscreen();
          if (screen.orientation && screen.orientation.lock) {
            await screen.orientation.lock('landscape');
            locked = true;
          }
        } catch (_) {}
      }
      if (!locked) {
        app.autoLandscapeDisabled = !app.autoLandscapeDisabled;
        showToast(app.autoLandscapeDisabled ? '已切回竖屏' : '已切换满屏横屏');
      }
      resizeViewport();
    } else {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
      } catch (_) {}
      setTimeout(resizeViewport, 120);
    }
  });

  document.querySelectorAll('.btn-mute-toggle').forEach(b => b.addEventListener('click', () => {
    sfx.toggleMute();
    updateMuteButtons();
  }));

  $('btn-create-room').addEventListener('click', () => {
    sfx.ensure();
    socket.emit('createRoom', { name: getNickname(), sessionToken: app.sessionToken || undefined, soloDebug: false }, (res) => {
      if (!res || !res.ok) return showToast((res && res.error) || '创建房间失败', true);
      saveSession(res.roomCode, res.playerId, res.sessionToken);
      history.replaceState(null, '', `?room=${res.roomCode}`);
      showScreen('lobby');
    });
  });

  $('btn-solo-debug').addEventListener('click', () => {
    sfx.ensure();
    socket.emit('createRoom', { name: getNickname(), sessionToken: app.sessionToken || undefined, soloDebug: true }, (res) => {
      if (!res || !res.ok) return showToast((res && res.error) || '启动试玩失败', true);
      saveSession(res.roomCode, res.playerId, res.sessionToken);
      history.replaceState(null, '', `?room=${res.roomCode}`);
      showScreen('lobby');
      showToast('🤖 已补齐 3 个戏精 AI（凑满 4 人局），还能自选体验好人或内鬼！');
    });
  });

  function doJoin() {
    sfx.ensure();
    const code = String($('room-code-input').value || '').trim().toUpperCase();
    if (code.length < 4) return showToast('请输入 6 位有效房间码', true);
    socket.emit('joinRoom', { roomCode: code, name: getNickname(), sessionToken: app.sessionToken || undefined }, (res) => {
      if (!res || !res.ok) return showToast((res && res.error) || '加入失败', true);
      saveSession(res.roomCode, res.playerId, res.sessionToken);
      history.replaceState(null, '', `?room=${res.roomCode}`);
      if (res.state === 'LOBBY') showScreen('lobby');
    });
  }
  $('btn-join-room').addEventListener('click', doJoin);
  $('room-code-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); });

  $('btn-leave-room').addEventListener('click', () => {
    socket.emit('leaveRoom');
    clearSession();
    history.replaceState(null, '', window.location.pathname);
    showScreen('entry');
  });

  $('btn-copy-link').addEventListener('click', () => {
    const url = `${window.location.origin}${window.location.pathname}?room=${app.roomCode}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => showToast(`邀请链接已复制（房间码 ${app.roomCode}）`)).catch(() => showToast(`房间码：${app.roomCode}`));
    } else showToast(`房间码：${app.roomCode}`);
  });

  $('chk-solo-bots').addEventListener('change', (e) => socket.emit('toggleSoloBots', { enabled: e.target.checked }));
  $('btn-sab-auto').addEventListener('click', () => socket.emit('updateRoomOptions', { saboteurCount: 0 }));
  $('btn-sab-1').addEventListener('click', () => socket.emit('updateRoomOptions', { saboteurCount: 1 }));
  $('btn-sab-2').addEventListener('click', () => socket.emit('updateRoomOptions', { saboteurCount: 2 }));
  $('btn-pref-random').addEventListener('click', () => socket.emit('updateRoomOptions', { rolePreference: 'RANDOM' }));
  $('btn-pref-agent').addEventListener('click', () => socket.emit('updateRoomOptions', { rolePreference: 'AGENT' }));
  $('btn-pref-sab').addEventListener('click', () => socket.emit('updateRoomOptions', { rolePreference: 'SABOTEUR' }));

  $('btn-start-game').addEventListener('click', () => {
    sfx.ensure();
    socket.emit('startGame', {}, (res) => {
      if (res && !res.ok) showToast(res.error || '无法开始', true);
    });
  });

  // 会议发言与投票
  const sendMChat = () => {
    const inp = $('meeting-chat-input');
    const txt = inp.value.trim();
    if (!txt) return;
    socket.emit('meetingChat', { text: txt });
    inp.value = '';
  };
  $('btn-send-mchat').addEventListener('click', sendMChat);
  $('meeting-chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendMChat(); });

  $('btn-confirm-vote').addEventListener('click', () => {
    if (!app.selectedSuspectId) return;
    socket.emit('submitMeetingVote', { targetId: app.selectedSuspectId });
  });
  $('btn-vote-skip').addEventListener('click', () => {
    socket.emit('submitMeetingVote', { targetId: 'SKIP' });
  });

  $('btn-play-again').addEventListener('click', () => socket.emit('playAgain', { backToLobby: false }));
  $('btn-back-lobby').addEventListener('click', () => socket.emit('playAgain', { backToLobby: true }));

  // RTT 延迟探测
  function measurePing() {
    if (!socket.connected) return;
    const t0 = performance.now();
    socket.emit('pingCheck', t0, () => {
      const rtt = Math.max(1, Math.round(performance.now() - t0));
      app.pingMs = rtt;
      const el = $('hud-ping');
      if (el) {
        el.textContent = `${rtt}ms`;
        el.className = 'hud-ping ' + (rtt < 110 ? 'good' : rtt < 230 ? 'warn' : 'bad');
      }
    });
  }
  setInterval(measurePing, 3000);

  // ======================== 12. Socket 服务端监听 ========================
  socket.on('connect', () => {
    setTimeout(measurePing, 300);
    if (app.roomCode && app.sessionToken) {
      socket.emit('joinRoom', {
        roomCode: app.roomCode,
        name: localStorage.getItem('st_nickname') || '机甲特工',
        sessionToken: app.sessionToken
      }, (res) => {
        if (res && res.ok && res.reconnected) showToast('⚡ 已无感重连回工坊！');
        else if (res && !res.ok) clearSession();
      });
    }
  });

  socket.on('lobbyState', (data) => { showScreen('lobby'); renderLobby(data); });
  socket.on('roleIntro', (payload) => showRoleIntro(payload));
  socket.on('phaseChange', (payload) => {
    if (payload.mapMeta) app.mapMeta = payload.mapMeta;
    if (payload.state === 'PLAYING') {
      showScreen('game');
      $('overlay-intro').classList.add('hidden');
      $('overlay-ejection').classList.add('hidden');
      resizeViewport();
    }
  });

  socket.on('gameState', (snap) => {
    if (app.screen !== 'game') showScreen('game');
    $('overlay-intro').classList.add('hidden');
    $('overlay-ejection').classList.add('hidden');
    app.snapshot = snap;
    app.lastSnapAt = performance.now();
    updateHUD(snap);
    consumeEvents(snap.events);
  });

  socket.on('meetingState', (data) => renderMeeting(data));
  socket.on('ejectionResult', (data) => showEjectionOverlay(data));
  socket.on('finalResult', (data) => renderFinalResult(data));

  socket.on('reconnectSync', (payload) => {
    if (payload.mapMeta) app.mapMeta = payload.mapMeta;
    if (payload.state === 'ROLE_INTRO') showRoleIntro(payload);
    else if (payload.state === 'PLAYING') {
      showScreen('game');
      $('overlay-intro').classList.add('hidden');
      $('overlay-ejection').classList.add('hidden');
      applyRoleHUD(payload.myRole);
      resizeViewport();
    }
  });

  // 弹窗本地秒表递减
  setInterval(() => {
    for (const id of ['intro-timer', 'meeting-timer']) {
      const el = $(id);
      if (!el) continue;
      const cur = Number(el.textContent);
      if (cur > 0) {
        if (id === 'intro-timer' && !$('overlay-intro').classList.contains('hidden')) el.textContent = cur - 1;
        if (id === 'meeting-timer' && app.screen === 'meeting') el.textContent = cur - 1;
      }
    }
  }, 1000);

  // ======================== 13. 启动 ========================
  function boot() {
    preloadAssets();
    updateMuteButtons();
    const saved = localStorage.getItem('st_nickname');
    if (saved) $('nickname-input').value = saved;
    const params = new URLSearchParams(window.location.search);
    const room = params.get('room');
    if (room) $('room-code-input').value = room.trim().toUpperCase().slice(0, 6);
    requestAnimationFrame(renderLoop);
  }
  boot();
})();
