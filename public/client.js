/**
 * public/client.js
 * 《表面队友》(Surface Teammates) 客户端核心逻辑
 * - Socket.IO 状态同步、断线无感重连、大厅与阵营自定义交互
 * - 60fps Canvas 矢量插值渲染（角色、机关、暗标水晶金光裁剪、烟雾匿名、冲击波与飘字特效）
 * - 键盘 + 手机多指触控虚拟摇杆 / 冷却扇形按钮双端控制
 * - Web Audio API 零外部素材实时合成音效引擎
 */

(() => {
  'use strict';

  const LOGIC_W = 800;
  const LOGIC_H = 560;
  const TILE = 40;
  const COLS = 20;
  const ROWS = 14;
  const PLAYER_R = 13;

  const EMOTE_MAP = {
    '1': '❓',
    '2': '❗',
    '3': '😄',
    '4': '😡'
  };

  const ITEM_META = {
    SMOKE: { icon: '💨', name: '烟雾弹', hint: '释放4.5s浓雾匿名(按E)' },
    DISGUISE: { icon: '🎭', name: '伪装卡', hint: '下次扫描阵营反色(按E)' }
  };

  // ======================== 1. Web Audio 实时合成音效引擎 ========================
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.muted = localStorage.getItem('st_muted') === '1';
    }

    ensure() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    toggleMute() {
      this.muted = !this.muted;
      localStorage.setItem('st_muted', this.muted ? '1' : '0');
      if (!this.muted) this.ensure();
      return this.muted;
    }

    playTone(freqStart, freqEnd, duration, type = 'sine', gainPeak = 0.16, delay = 0) {
      const ctx = this.ensure();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
      }
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    playNoiseBurst(duration = 0.18, filterFreq = 650, gainPeak = 0.22) {
      const ctx = this.ensure();
      if (!ctx) return;
      const bufferSize = Math.floor(ctx.sampleRate * duration);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(filterFreq, ctx.currentTime);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(gainPeak, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start();
    }

    play(name) {
      if (this.muted) return;
      switch (name) {
        case 'coin': // 清脆升调
          this.playTone(880, 1175, 0.09, 'sine', 0.15, 0);
          this.playTone(1318, 1760, 0.14, 'triangle', 0.14, 0.07);
          break;
        case 'poison': // 吃毒水晶低沉不和谐杂音
          this.playTone(195, 92, 0.28, 'sawtooth', 0.18, 0);
          this.playTone(182, 85, 0.28, 'square', 0.1, 0.02);
          break;
        case 'push': // 空气重击声
          this.playNoiseBurst(0.16, 720, 0.25);
          this.playTone(180, 58, 0.15, 'sine', 0.22, 0);
          break;
        case 'fall': // 掉坑下坠滑音
          this.playTone(440, 72, 0.42, 'triangle', 0.2, 0);
          break;
        case 'scan': // 科幻雷达提示音
          this.playTone(660, 880, 0.11, 'sine', 0.14, 0);
          this.playTone(990, 1320, 0.12, 'sine', 0.14, 0.1);
          this.playTone(1320, 1760, 0.22, 'triangle', 0.16, 0.2);
          break;
        case 'doorUnlock': // 大门解锁明亮和弦音效
          this.playTone(523.25, 523.25, 0.25, 'triangle', 0.14, 0);
          this.playTone(659.25, 659.25, 0.25, 'triangle', 0.14, 0.07);
          this.playTone(783.99, 783.99, 0.28, 'triangle', 0.15, 0.14);
          this.playTone(1046.5, 1046.5, 0.36, 'sine', 0.17, 0.21);
          break;
        case 'item':
        case 'disguise':
          this.playTone(587, 880, 0.14, 'sine', 0.14, 0);
          break;
        case 'smoke':
          this.playNoiseBurst(0.32, 420, 0.2);
          break;
        case 'crownSpawn':
          this.playTone(784, 1046, 0.15, 'triangle', 0.15, 0);
          this.playTone(1046, 1568, 0.25, 'triangle', 0.16, 0.13);
          break;
        case 'crownDrop':
          this.playTone(620, 260, 0.22, 'sawtooth', 0.14, 0);
          break;
        case 'quest':
          this.playTone(784, 987, 0.1, 'sine', 0.15, 0);
          this.playTone(1174, 1568, 0.22, 'sine', 0.16, 0.09);
          break;
        default:
          break;
      }
    }
  }

  const sfx = new SoundEngine();

  // ======================== 2. 客户端全局状态 ========================
  // 优先直连 WebSocket，避免跨国弱网下被 HTTP Long-Polling 拖慢卡顿
  const socket = io({
    autoConnect: true,
    transports: ['websocket', 'polling'],
    upgrade: true
  });

  const BASE_SPEED = 180;
  const CROWN_SPEED_MULT = 0.8;

  const appState = {
    screen: 'entry',
    roomCode: sessionStorage.getItem('st_room_code') || '',
    sessionToken: sessionStorage.getItem('st_session_token') || '',
    playerId: sessionStorage.getItem('st_player_id') || '',
    hostId: '',
    lobbyData: null,

    // 当前关卡静态地形元数据与离屏缓存
    levelMeta: null,
    staticMapCanvas: null,
    staticMapKey: '',
    // 最新收到的 PLAYING 状态快照
    snapshot: null,
    // 客户端平滑插值与预测字典: playerId -> { rx, ry, rAngle }
    renderPlayers: new Map(),

    // 视觉特效池
    pushWaves: [],   // { x, y, angle, radius, age, maxAge }
    floatTexts: [],  // { x, y, text, color, age, maxAge }
    particles: [],   // { x, y, vx, vy, color, size, age, maxAge }
    seenBannerId: null,

    // 输入状态（供客户端 0 延迟移动预测与服务端智能节流同步共用）
    keys: new Set(),
    joyActive: false,
    joyPointerId: null,
    joyDx: 0,
    joyDy: 0,
    curInputX: 0,
    curInputY: 0,
    lastSentDx: 0,
    lastSentDy: 0,
    lastInputSendAt: 0,
    pendingInputTimer: null,
    lastLocalPushAt: 0,
    lastSnapRecvAt: 0,

    // 手机竖屏自动 90° 满屏横屏旋转状态
    isRotatedLandscape: false,
    autoLandscapeDisabled: false,
    pingMs: 0,

    // 终局投票选择
    voteCandidates: [],
    voteSelected: new Set(),
    voteLoneWolf: false,
    voteSubmitted: false
  };

  // ======================== 3. DOM 元素缓存 ========================
  const $ = (id) => document.getElementById(id);

  const screens = {
    entry: $('screen-entry'),
    lobby: $('screen-lobby'),
    game: $('screen-game'),
    vote: $('screen-vote'),
    final: $('screen-final')
  };

  const canvas = $('game-canvas');
  const ctx = canvas.getContext('2d');

  // ======================== 4. 界面辅助与手机自动真横屏管理 ========================
  function syncMobileOrientationMode() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isPortraitPhone = vw <= 900 && vh > vw;
    const shouldRotate = appState.screen === 'game' && isPortraitPhone && !appState.autoLandscapeDisabled;

    appState.isRotatedLandscape = shouldRotate;
    document.body.classList.toggle('mobile-auto-landscape', shouldRotate);

    const fsBtn = $('btn-fullscreen-land');
    if (fsBtn) {
      if (isPortraitPhone) {
        fsBtn.textContent = shouldRotate ? '🔄 竖屏' : '🔄 横屏';
      } else {
        fsBtn.textContent = document.fullscreenElement ? '⛶ 退出' : '⛶ 全屏';
      }
    }
  }

  function showScreen(name) {
    appState.screen = name;
    for (const [k, el] of Object.entries(screens)) {
      el.classList.toggle('active', k === name);
    }
    syncMobileOrientationMode();
    if (name === 'game') {
      requestAnimationFrame(resizeCanvas);
    }
  }

  function showToast(msg, isError = false) {
    const box = $('toast-container');
    const item = document.createElement('div');
    item.className = 'toast' + (isError ? ' error' : '');
    item.textContent = msg;
    box.appendChild(item);
    setTimeout(() => {
      item.remove();
    }, 3000);
  }

  function updateMuteButtons() {
    const muted = sfx.muted;
    $('btn-mute-lobby').textContent = muted ? '🔇 已静音' : '🔊 音效开';
    $('btn-mute-game').textContent = muted ? '🔇' : '🔊';
  }

  function saveSession(roomCode, playerId, sessionToken) {
    appState.roomCode = roomCode;
    appState.playerId = playerId;
    appState.sessionToken = sessionToken;
    sessionStorage.setItem('st_room_code', roomCode);
    sessionStorage.setItem('st_player_id', playerId);
    sessionStorage.setItem('st_session_token', sessionToken);
  }

  function clearSession() {
    appState.roomCode = '';
    appState.playerId = '';
    sessionStorage.removeItem('st_room_code');
    sessionStorage.removeItem('st_player_id');
  }

  function getNickname() {
    let val = $('nickname-input').value.trim();
    if (!val) {
      const randNames = ['表面兄弟', '老六本六', '影帝候选', '演技大师', '快乐圆球', '神秘特工'];
      val = randNames[Math.floor(Math.random() * randNames.length)] + Math.floor(10 + Math.random() * 89);
      $('nickname-input').value = val;
    }
    localStorage.setItem('st_nickname', val);
    return val;
  }

  // ======================== 5. 画布等比缩放（零遮挡适配物理横屏、自动旋转横屏与电脑） ========================
  function resizeCanvas() {
    syncMobileOrientationMode();
    if (appState.screen !== 'game') return;
    const stage = document.querySelector('.game-stage-area');
    if (!stage) return;

    // 关键：使用 clientWidth / clientHeight 读取未受 CSS rotate(90deg) 影响的局部逻辑宽高
    const stageW = stage.clientWidth;
    const stageH = stage.clientHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rotated = appState.isRotatedLandscape;
    const isPortraitMobile = !rotated && vw <= 640 && vh > vw;
    const isLandscapeCompact = rotated || (vh <= 500 && vw > vh);
    const isTouchVisible = getComputedStyle($('touch-controls')).display !== 'none';

    let availW = stageW - 16;
    let availH = stageH - 16;

    if (isPortraitMobile) {
      // 仅在用户主动切回竖屏模式时使用上下排布
      const cardH = $('private-hud-card').offsetHeight || 86;
      const emoteH = $('emote-bar').offsetHeight || 38;
      availH = stageH - cardH - emoteH - (isTouchVisible ? 140 : 24);
      availW = stageW - 12;
    } else if (isLandscapeCompact) {
      // 手机真横屏 / 自动90°横屏 (如 844x390)：左右两侧留出安全侧翼放私密卡、摇杆与技能按钮，确保零重叠
      availW = Math.max(240, stageW - 332);
      availH = Math.max(160, stageH - 10);
    } else {
      // 桌面与平板横屏
      if (stageW > 920) {
        availW = stageW - 430;
      } else if (isTouchVisible) {
        availW = Math.max(300, stageW - 310);
      }
    }

    const scale = Math.max(0.25, Math.min(availW / LOGIC_W, availH / LOGIC_H));
    const displayW = Math.floor(LOGIC_W * scale);
    const displayH = Math.floor(LOGIC_H * scale);

    canvas.style.width = `${displayW}px`;
    canvas.style.height = `${displayH}px`;
  }

  window.addEventListener('resize', resizeCanvas);
  window.addEventListener('orientationchange', () => setTimeout(resizeCanvas, 120));

  // ======================== 6. 大厅与房间设置 UI 渲染 ========================
  function renderLobby(data) {
    appState.lobbyData = data;
    appState.hostId = data.hostId;
    const isHost = data.hostId === appState.playerId;

    $('lobby-room-code').textContent = data.roomCode;
    $('lobby-player-count').textContent = `(${data.players.length}/8)`;
    $('lobby-pattern-badge').textContent = data.patternPreview || '待定';

    // 渲染 8 个座位卡
    const grid = $('lobby-players-grid');
    grid.innerHTML = '';
    for (let i = 0; i < 8; i++) {
      const p = data.players[i];
      const card = document.createElement('div');
      if (p) {
        card.className = 'seat-card' + (p.id === appState.playerId ? ' is-self' : '');
        const tags = [];
        if (p.isHost) tags.push('👑 房主');
        if (p.id === appState.playerId) tags.push('我');
        if (p.isAI) tags.push('🤖 调试AI');
        if (!p.connected) tags.push('⚡ 重连中...');
        card.innerHTML = `
          <div class="seat-avatar" style="background:${p.avatarColor}"></div>
          <div class="seat-info">
            <span class="seat-name"></span>
            <span class="seat-tags">${tags.join(' · ') || '已就绪'}</span>
          </div>
        `;
        card.querySelector('.seat-name').textContent = p.name;
      } else {
        card.className = 'seat-card empty';
        card.innerHTML = `
          <div class="seat-avatar" style="background:#1e293b;border-color:#475569"></div>
          <div class="seat-info">
            <span class="seat-name">等待加入...</span>
            <span class="seat-tags">空席位</span>
          </div>
        `;
      }
      grid.appendChild(card);
    }

    // 阵营模式按钮状态
    const activeTeams = data.teamConfig.filter(n => n > 0).length;
    $('btn-auto-balance').classList.toggle('active', data.autoTeamBalance);
    $('btn-custom-2team').classList.toggle('active', !data.autoTeamBalance && activeTeams === 2);
    $('btn-custom-3team').classList.toggle('active', !data.autoTeamBalance && activeTeams === 3);

    $('btn-auto-balance').disabled = !isHost;
    $('btn-custom-2team').disabled = !isHost;
    $('btn-custom-3team').disabled = !isHost || data.players.length < 6;

    // 渲染各阵营人数步进器（不写死红蓝对应谁，显示“阵营 A / 阵营 B / 阵营 C (随机映射颜色)”）
    const sliders = $('team-custom-controls');
    sliders.innerHTML = '';
    const labels = ['阵营 1 人数', '阵营 2 人数', '阵营 3 人数 (可选)'];
    const slots = data.teamConfig.length === 3 ? data.teamConfig : [data.teamConfig[0] || 0, data.teamConfig[1] || 0, 0];

    const slotCountToShow = (!data.autoTeamBalance && data.teamConfig.length === 3) || activeTeams === 3 ? 3 : 2;
    for (let idx = 0; idx < slotCountToShow; idx++) {
      const row = document.createElement('div');
      row.className = 'team-count-row';
      const val = slots[idx] || 0;
      row.innerHTML = `
        <span>${labels[idx]}</span>
        <div class="stepper">
          <button type="button" data-idx="${idx}" data-delta="-1" ${!isHost ? 'disabled' : ''}>−</button>
          <strong>${val} 人</strong>
          <button type="button" data-idx="${idx}" data-delta="1" ${!isHost ? 'disabled' : ''}>+</button>
        </div>
      `;
      sliders.appendChild(row);
    }

    sliders.querySelectorAll('button[data-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!isHost) return;
        const idx = Number(btn.dataset.idx);
        const delta = Number(btn.dataset.delta);
        const next = slots.slice(0, slotCountToShow);
        next[idx] = Math.max(0, Math.min(8, (next[idx] || 0) + delta));
        socket.emit('updateTeamConfig', { autoBalance: false, teamConfig: next });
      });
    });

    // 校验提示
    const msgEl = $('lobby-validation-msg');
    msgEl.textContent = data.validationMessage;
    msgEl.className = 'validation-msg ' + (data.canStart ? 'ok' : 'bad');

    // 单人调试 AI 开关
    const chk = $('chk-solo-bots');
    chk.checked = Boolean(data.soloDebugMode);
    chk.disabled = !isHost;

    // 开始按钮
    const startBtn = $('btn-start-game');
    if (isHost) {
      startBtn.disabled = !data.canStart;
      startBtn.textContent = data.canStart ? '🚀 开始游戏' : '⏳ 等待满足开局条件';
    } else {
      startBtn.disabled = true;
      startBtn.textContent = '⏳ 等待房主开始游戏...';
    }
  }

  // ======================== 7. 游戏阶段浮层与 HUD 更新 ========================
  function applyPrivateIdentityHUD(myTeam, patternText, sideQuest) {
    if (myTeam) {
      const badge = $('hud-team-badge');
      badge.style.borderColor = myTeam.color;
      badge.style.background = `${myTeam.color}24`;
      badge.querySelector('.dot').style.background = myTeam.color;
      $('hud-team-name').textContent = `你的阵营：${myTeam.name}`;
      $('hud-team-name').style.color = myTeam.color;
    }
    if (patternText) {
      $('hud-pattern-text').textContent = `本局格局：${patternText}`;
    }
    if (sideQuest) {
      $('hud-quest-desc').textContent = sideQuest.desc;
      if (sideQuest.completed) {
        $('hud-quest-status').textContent = '✅ 已完成';
        $('hud-quest-status').style.color = '#4ade80';
      } else {
        $('hud-quest-status').textContent = `${sideQuest.progress || 0}/${sideQuest.target}`;
        $('hud-quest-status').style.color = '#fde047';
      }
    }
  }

  function showRoundIntroOverlay(payload) {
    appState.levelMeta = payload.levelMeta;
    appState.snapshot = null;
    appState.renderPlayers.clear();
    appState.pushWaves = [];
    appState.floatTexts = [];
    appState.particles = [];

    showScreen('game');
    $('overlay-round-result').classList.add('hidden');
    $('overlay-intro').classList.remove('hidden');
    $('spectate-bar').classList.add('hidden');
    $('event-banner').classList.add('hidden');

    const lv = payload.levelMeta;
    $('intro-level-tag').textContent = `第 ${lv.number} / 3 关`;
    $('intro-level-name').textContent = `《${lv.name}》`;
    $('intro-level-sub').textContent = lv.subtitle;

    const pill = $('intro-team-pill');
    pill.textContent = `你的秘密阵营：${payload.myTeam.name}`;
    pill.style.borderColor = payload.myTeam.color;
    pill.style.color = payload.myTeam.color;
    pill.style.background = `${payload.myTeam.color}22`;

    $('intro-pattern-line').innerHTML = `本局人数格局：<strong>${payload.patternText}</strong>（己方人数未知，谨防表面队友！）`;

    if (payload.mySideQuest) {
      $('intro-quest-title').textContent = payload.mySideQuest.title;
      $('intro-quest-desc').textContent = payload.mySideQuest.desc;
    }

    $('intro-timer').textContent = Math.ceil(payload.stateTimer || 5);
    $('hud-level-title').textContent = `第 ${lv.number}/3 关 · ${lv.name}`;
    $('hud-my-score').textContent = `⭐ ${payload.myScore} 分`;
    applyPrivateIdentityHUD(payload.myTeam, payload.patternText, payload.mySideQuest);
  }

  function showRoundResultOverlay(payload) {
    showScreen('game');
    $('overlay-intro').classList.add('hidden');
    $('overlay-round-result').classList.remove('hidden');

    const sum = payload.roundSummary;
    const banner = $('rr-status-banner');
    if (sum.wipedOut) {
      banner.className = 'rr-status-banner wipe';
      banner.textContent = '💥 协作失败团灭！全员本关得分清零！';
      $('rr-status-desc').textContent = `仅 ${sum.escapedCount}/${sum.totalPlayers} 人进门（至少需 ${sum.requiredEscapes} 人过关）`;
      sfx.play('fall');
    } else {
      banner.className = 'rr-status-banner ok';
      banner.textContent = `✅ 第 ${sum.levelNumber} 关协作达标！`;
      $('rr-status-desc').textContent = `成功进门 ${sum.escapedCount}/${sum.totalPlayers} 人（达标线 ${sum.requiredEscapes} 人），本关得分已入账`;
      sfx.play('doorUnlock');
    }

    const list = $('rr-players-list');
    list.innerHTML = '';
    for (const p of sum.players) {
      const row = document.createElement('div');
      row.className = 'rr-row';
      const deltaStr = p.finalRoundDelta >= 0 ? `+${p.finalRoundDelta}` : `${p.finalRoundDelta}`;
      const statusTag = p.escaped ? '🚪已过关' : '💀未进门';
      row.innerHTML = `
        <div class="rr-row-left">
          <span class="rr-dot" style="background:${p.avatarColor}"></span>
          <strong class="p-name"></strong>
          <small style="color:#94a3b8">${statusTag}</small>
        </div>
        <div>
          <span style="color:${sum.wipedOut ? '#f87171' : '#4ade80'};margin-right:10px;font-weight:700">本关 ${deltaStr}</span>
          <strong>总分 ${p.totalScore}</strong>
        </div>
      `;
      row.querySelector('.p-name').textContent = p.name + (p.id === appState.playerId ? ' (你)' : '');
      list.appendChild(row);
    }

    const q = payload.mySideQuest;
    if (q) {
      $('rr-my-quest-summary').textContent = q.completed
        ? `🎯 你的秘密副任务【${q.title}】：✅ 已完成 (+${q.reward}分${sum.wipedOut ? '，但因团灭一并清零' : ''})`
        : `🎯 你的秘密副任务【${q.title}】：❌ 未达成`;
    }
    $('rr-timer').textContent = Math.ceil(payload.stateTimer || 6);
  }

  function updateHUDFromSnapshot(snap) {
    $('hud-level-title').textContent = `第 ${snap.levelNumber}/3 关 · ${snap.levelName}`;

    const doorEl = $('hud-door-status');
    if (snap.doorUnlocked) {
      doorEl.className = 'hud-pill unlocked';
      doorEl.textContent = '🔓 大门已开启';
    } else {
      const pct = Math.round((snap.doorProgress || 0) * 100);
      doorEl.className = 'hud-pill locked';
      doorEl.textContent = pct > 0 ? `🔒 解锁中 ${pct}%` : '🔒 大门未开 (踩A+B)';
    }

    const timerEl = $('hud-timer');
    timerEl.textContent = `${snap.timeLeft.toFixed(1)}s`;
    timerEl.classList.toggle('urgent', snap.timeLeft <= 10);

    $('hud-escape-progress').textContent = `进门 ${snap.escapedCount}/${snap.totalPlayers} (需≥${snap.requiredEscapes}人)`;
    $('hud-my-score').textContent = `⭐ ${snap.self.score} 分`;

    applyPrivateIdentityHUD(snap.self.myTeam, snap.self.patternText, snap.self.sideQuest);

    // 更新道具栏与触屏道具按钮
    const itemBox = $('hud-item-box');
    const touchItemBtn = $('btn-touch-item');
    if (snap.self.heldItem && ITEM_META[snap.self.heldItem]) {
      const m = ITEM_META[snap.self.heldItem];
      itemBox.classList.remove('empty');
      $('hud-item-icon').textContent = m.icon;
      $('hud-item-name').textContent = m.name;
      $('hud-item-hint').textContent = m.hint;

      touchItemBtn.classList.remove('disabled');
      $('touch-item-label').textContent = m.name;
      $('touch-item-sub').textContent = '点击释放';
    } else if (snap.self.disguiseActive) {
      itemBox.classList.remove('empty');
      $('hud-item-icon').textContent = '🎭';
      $('hud-item-name').textContent = '伪装生效中';
      $('hud-item-hint').textContent = '下次参与扫描圈将反色计入';

      touchItemBtn.classList.add('disabled');
      $('touch-item-label').textContent = '已伪装';
      $('touch-item-sub').textContent = '待扫描';
    } else {
      itemBox.classList.add('empty');
      $('hud-item-icon').textContent = '🎒';
      $('hud-item-name').textContent = '无道具';
      $('hud-item-hint').textContent = '拾取 M烟雾 / D伪装 (按E)';

      touchItemBtn.classList.add('disabled');
      $('touch-item-label').textContent = '道具';
      $('touch-item-sub').textContent = '空';
    }

    // 更新触屏推搡按钮扇形冷却遮罩
    const cd = snap.self.pushCooldown || 0;
    const maxCd = snap.self.pushCooldownMax || 4.0;
    const mask = $('push-cd-mask');
    if (cd > 0.02) {
      const deg = Math.min(360, Math.round((cd / maxCd) * 360));
      mask.style.background = `conic-gradient(rgba(15, 23, 42, 0.82) ${deg}deg, transparent ${deg}deg)`;
      $('touch-push-cd').textContent = `${cd.toFixed(1)}s`;
    } else {
      mask.style.background = 'none';
      $('touch-push-cd').textContent = '就绪';
    }

    // 顶部居中事件横幅
    const bannerEl = $('event-banner');
    if (snap.banner) {
      bannerEl.className = `event-banner ${snap.banner.style || 'info'}`;
      bannerEl.textContent = snap.banner.text;
    } else {
      bannerEl.classList.add('hidden');
    }

    // 本人过关观战提示
    const me = snap.players.find(p => p.isSelf);
    $('spectate-bar').classList.toggle('hidden', !(me && me.escaped));
  }

  // ======================== 8. 终局认亲投票与终局结算 UI ========================
  function renderDeductionVote(payload) {
    showScreen('vote');
    appState.voteCandidates = payload.candidates || [];
    appState.voteSelected = new Set((payload.myVote && payload.myVote.selectedIds) || []);
    appState.voteLoneWolf = Boolean(payload.myVote && payload.myVote.isLoneWolf);
    appState.voteSubmitted = Boolean(payload.myVote && payload.myVote.submitted);

    $('vote-timer').textContent = Math.ceil(payload.stateTimer || 30);
    $('vote-my-team').textContent = payload.myTeam.name;
    $('vote-my-team').style.color = payload.myTeam.color;
    $('vote-pattern').textContent = payload.patternText;
    $('vote-progress-text').textContent = `已提交 ${payload.submittedCount} / ${payload.totalPlayers} 人`;

    refreshVoteCardsUI();
  }

  function refreshVoteCardsUI() {
    const grid = $('vote-candidates-grid');
    grid.innerHTML = '';

    for (const c of appState.voteCandidates) {
      const selected = !appState.voteLoneWolf && appState.voteSelected.has(c.id);
      const card = document.createElement('div');
      card.className = 'vote-card' + (selected ? ' selected' : '');
      card.innerHTML = `
        <div class="seat-avatar" style="background:${c.avatarColor}"></div>
        <div class="seat-info">
          <span class="seat-name"></span>
          <span class="seat-tags">闯关累计 ${c.score} 分</span>
        </div>
        <div class="vote-check">${selected ? '✓' : ''}</div>
      `;
      card.querySelector('.seat-name').textContent = c.name;
      card.addEventListener('click', () => {
        if (appState.voteSubmitted) return;
        appState.voteLoneWolf = false;
        if (appState.voteSelected.has(c.id)) {
          appState.voteSelected.delete(c.id);
        } else {
          appState.voteSelected.add(c.id);
        }
        refreshVoteCardsUI();
      });
      grid.appendChild(card);
    }

    const lwBtn = $('btn-lone-wolf');
    lwBtn.classList.toggle('selected', appState.voteLoneWolf);

    const subBtn = $('btn-submit-vote');
    if (appState.voteSubmitted) {
      subBtn.disabled = true;
      subBtn.textContent = '🔒 已锁定认亲名单，等待其他人...';
    } else {
      const hasChoice = appState.voteLoneWolf || appState.voteSelected.size > 0;
      subBtn.disabled = !hasChoice;
      subBtn.textContent = hasChoice ? '✅ 确认提交认亲名单' : '请勾选队友 或 选择“我是独狼”';
    }
  }

  function renderFinalResult(data) {
    showScreen('final');
    appState.hostId = data.hostId;
    const isHost = data.hostId === appState.playerId;
    const sum = data.summary;

    const winners = sum.teamRankings.filter(t => t.isWinner);
    const winNames = winners.map(w => w.name).join(' & ');
    $('final-winner-banner').textContent = `🏆 ${winNames} 夺得最终胜利！（人均 ${winners[0].avgScore} 分）`;
    sfx.play('doorUnlock');

    // 1. 阵营人均分排行
    const teamsRow = $('final-teams-row');
    teamsRow.innerHTML = '';
    for (const t of sum.teamRankings) {
      const card = document.createElement('div');
      card.className = 'team-result-card' + (t.isWinner ? ' winner' : '');
      card.style.borderColor = t.isWinner ? '#facc15' : t.color;
      card.innerHTML = `
        <div>
          <strong style="color:${t.color};font-size:16px">${t.isWinner ? '👑 ' : ''}${t.name}</strong>
          <div style="font-size:12px;color:#94a3b8;margin-top:4px">
            人数：${t.memberCount} 人 · 阵营总分：${t.totalScore} 分
          </div>
        </div>
        <div style="text-align:right">
          <div style="font-size:11px;color:#cbd5e1">阵营人均分</div>
          <div class="team-avg-num" style="color:${t.color}">${t.avgScore}</div>
        </div>
      `;
      teamsRow.appendChild(card);
    }

    // 2. 四大趣味称号
    const awardsGrid = $('final-awards-grid');
    awardsGrid.innerHTML = '';
    for (const aw of sum.awards) {
      const card = document.createElement('div');
      card.className = 'award-card';
      card.innerHTML = `
        <span class="award-title">${aw.icon} ${aw.title}</span>
        <div class="award-winner">
          <span class="rr-dot" style="background:${aw.avatarColor}"></span>
          <span class="aw-name"></span>
        </div>
        <span class="award-detail">${aw.detail}</span>
      `;
      card.querySelector('.aw-name').textContent = aw.playerName;
      awardsGrid.appendChild(card);
    }

    // 3. 全员真实阵营与得分明细
    const table = $('final-players-table');
    table.innerHTML = '';
    const nameById = new Map(sum.players.map(p => [p.id, p.name]));

    for (const p of sum.players) {
      let voteDesc = '未投票';
      if (p.vote.submitted) {
        if (p.vote.isLoneWolf) {
          voteDesc = '指认：🐺独狼';
        } else if (p.vote.selectedIds.length > 0) {
          voteDesc = '指认：' + p.vote.selectedIds.map(id => nameById.get(id) || id).join('、');
        }
      }
      const row = document.createElement('div');
      row.className = 'final-p-row';
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;min-width:0">
          <span class="rr-dot" style="background:${p.avatarColor};flex-shrink:0"></span>
          <div style="min-width:0">
            <div>
              <strong class="fp-name"></strong>
              <span class="final-team-tag" style="color:${p.teamColor};margin-left:6px">${p.teamName}</span>
            </div>
            <div class="fp-vote" style="font-size:11px;color:#94a3b8"></div>
          </div>
        </div>
        <div style="text-align:right;white-space:nowrap">
          <div style="font-size:11px;color:${p.voteCorrect ? '#4ade80' : '#94a3b8'}">
            闯关 ${p.gameScore} ${p.voteCorrect ? '+ 认亲 40' : '+ 认亲 0'}
          </div>
          <strong style="font-size:15px;color:#facc15">${p.finalScore} 分</strong>
        </div>
      `;
      row.querySelector('.fp-name').textContent = p.name + (p.id === appState.playerId ? ' (你)' : '');
      row.querySelector('.fp-vote').textContent = voteDesc;
      table.appendChild(row);
    }

    // 4. 绘制环形投票认亲连线图
    drawVoteGraph(sum.players);

    // 5. 按钮权限
    $('btn-play-again').disabled = !isHost;
    $('btn-back-lobby').disabled = !isHost;
    $('btn-play-again').textContent = isHost ? '🔄 再来一局（重新随机阵营）' : '⏳ 等待房主开启下一局';
  }

  function drawVoteGraph(players) {
    const gCanvas = $('vote-graph-canvas');
    const gCtx = gCanvas.getContext('2d');
    const W = gCanvas.width;
    const H = gCanvas.height;
    gCtx.clearRect(0, 0, W, H);

    const cx = W / 2;
    const cy = H / 2 + 4;
    const radius = Math.min(W, H) * 0.34;
    const nodes = new Map();

    players.forEach((p, i) => {
      const ang = -Math.PI / 2 + (i * Math.PI * 2) / players.length;
      nodes.set(p.id, {
        p,
        x: cx + Math.cos(ang) * radius,
        y: cy + Math.sin(ang) * radius
      });
    });

    // 先画投票指认箭头曲线
    for (const p of players) {
      if (!p.vote.submitted || p.vote.isLoneWolf) continue;
      const from = nodes.get(p.id);
      for (const targetId of p.vote.selectedIds) {
        const to = nodes.get(targetId);
        if (!from || !to) continue;
        const isCorrect = from.p.teamId === to.p.teamId;

        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const ctrlX = (from.x + to.x) / 2 + nx * 18;
        const ctrlY = (from.y + to.y) / 2 + ny * 18;

        // 终点缩退到目标节点外围
        const endAngle = Math.atan2(to.y - ctrlY, to.x - ctrlX);
        const endX = to.x - Math.cos(endAngle) * 20;
        const endY = to.y - Math.sin(endAngle) * 20;

        gCtx.save();
        gCtx.beginPath();
        gCtx.strokeStyle = isCorrect ? '#22c55e' : '#ef4444';
        gCtx.lineWidth = isCorrect ? 2.4 : 1.8;
        if (!isCorrect) gCtx.setLineDash([5, 4]);
        gCtx.moveTo(from.x, from.y);
        gCtx.quadraticCurveTo(ctrlX, ctrlY, endX, endY);
        gCtx.stroke();

        // 箭头三角形
        gCtx.setLineDash([]);
        gCtx.fillStyle = isCorrect ? '#22c55e' : '#ef4444';
        gCtx.beginPath();
        gCtx.moveTo(endX, endY);
        gCtx.lineTo(endX - Math.cos(endAngle - 0.45) * 8, endY - Math.sin(endAngle - 0.45) * 8);
        gCtx.lineTo(endX - Math.cos(endAngle + 0.45) * 8, endY - Math.sin(endAngle + 0.45) * 8);
        gCtx.closePath();
        gCtx.fill();
        gCtx.restore();
      }
    }

    // 再画玩家节点（外圈为真实阵营色，内球为玩家皮肤色）
    for (const { p, x, y } of nodes.values()) {
      gCtx.save();
      // 真实阵营外发光环
      gCtx.beginPath();
      gCtx.arc(x, y, 17, 0, Math.PI * 2);
      gCtx.fillStyle = '#0f172a';
      gCtx.fill();
      gCtx.lineWidth = 3.5;
      gCtx.strokeStyle = p.teamColor;
      gCtx.stroke();

      // 玩家外观小球
      gCtx.beginPath();
      gCtx.arc(x, y, 11, 0, Math.PI * 2);
      gCtx.fillStyle = p.avatarColor;
      gCtx.fill();

      // 昵称与独狼标记
      gCtx.font = 'bold 11px sans-serif';
      gCtx.textAlign = 'center';
      gCtx.fillStyle = '#f8fafc';
      const label = p.name + (p.vote.submitted && p.vote.isLoneWolf ? ' 🐺' : '');
      gCtx.fillText(label, x, y + 30);
      gCtx.restore();
    }
  }

  // ======================== 9. 60fps Canvas 游戏主画面矢量渲染 ========================
  let lastFrameTime = performance.now();

  function spawnBurstParticles(x, y, color, count = 12) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = 40 + Math.random() * 90;
      appState.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        color,
        size: 2.5 + Math.random() * 3,
        age: 0,
        maxAge: 0.45 + Math.random() * 0.25
      });
    }
  }

  function consumeServerEvents(events) {
    if (!Array.isArray(events)) return;
    for (const e of events) {
      if (e.type === 'pushWave') {
        // 若客户端刚刚在本地 0ms 瞬发过本人的推搡波纹与音效，则忽略此次回包防重复播放
        const me = appState.snapshot && appState.snapshot.players.find(p => p.isSelf);
        const isDuplicateSelfPush =
          me &&
          performance.now() - appState.lastLocalPushAt < 650 &&
          Math.hypot(e.x - me.x, e.y - me.y) < 60;
        if (!isDuplicateSelfPush) {
          if (e.sound) sfx.play(e.sound);
          appState.pushWaves.push({
            x: e.x,
            y: e.y,
            angle: e.angle,
            radius: e.radius || 65,
            age: 0,
            maxAge: 0.26
          });
        }
        continue;
      }

      if (e.sound) sfx.play(e.sound);
      if (e.type === 'floatText') {
        appState.floatTexts.push({
          x: e.x,
          y: e.y,
          text: e.text,
          color: e.color || '#fff',
          age: 0,
          maxAge: 1.05
        });
      } else if (e.type === 'playerFall') {
        spawnBurstParticles(e.x, e.y, '#ef4444', 14);
      } else if (e.type === 'playerEscape') {
        spawnBurstParticles(e.x, e.y, '#4ade80', 16);
      } else if (e.type === 'scanComplete') {
        spawnBurstParticles(e.x, e.y, e.allSame ? '#34d399' : '#f87171', 22);
      } else if (e.type === 'crownSpawn' || e.type === 'crownPickup') {
        spawnBurstParticles(e.x, e.y, '#facc15', 16);
      }
    }
  }

  function renderFrame(now) {
    const dt = Math.min(0.1, (now - lastFrameTime) / 1000);
    lastFrameTime = now;

    if (appState.screen === 'game' && appState.levelMeta) {
      drawGameWorld(dt, now / 1000);
    }

    requestAnimationFrame(renderFrame);
  }

  /**
   * 预渲染静态地形层到离屏 Canvas，60fps 主循环单次 drawImage 贴图，大幅降低手机端渲染耗时
   */
  function ensureStaticMapCache(meta) {
    const key = `${meta.index}_${meta.number}`;
    if (appState.staticMapCanvas && appState.staticMapKey === key) {
      return appState.staticMapCanvas;
    }
    const off = document.createElement('canvas');
    off.width = LOGIC_W;
    off.height = LOGIC_H;
    const octx = off.getContext('2d');
    const grid = meta.grid;

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const ch = grid[r][c];
        const x = c * TILE;
        const y = r * TILE;

        // 默认深色棋盘地板
        octx.fillStyle = (r + c) % 2 === 0 ? '#131c33' : '#16203a';
        octx.fillRect(x, y, TILE, TILE);

        if (ch === '#') {
          octx.fillStyle = '#283655';
          octx.fillRect(x, y, TILE, TILE);
          octx.fillStyle = '#384b73';
          octx.fillRect(x + 2, y + 2, TILE - 4, TILE - 8);
          octx.strokeStyle = '#0b1020';
          octx.lineWidth = 1.5;
          octx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
        } else if (ch === 'S') {
          octx.fillStyle = 'rgba(56, 189, 248, 0.08)';
          octx.fillRect(x + 2, y + 2, TILE - 4, TILE - 4);
        } else if (ch === 'P') {
          octx.fillStyle = '#050711';
          octx.fillRect(x, y, TILE, TILE);
          octx.strokeStyle = 'rgba(139, 92, 246, 0.28)';
          octx.lineWidth = 1.5;
          octx.strokeRect(x + 3, y + 3, TILE - 6, TILE - 6);
          octx.fillStyle = 'rgba(88, 28, 135, 0.22)';
          octx.fillRect(x + 8, y + 8, TILE - 16, TILE - 16);
        } else if (ch === 'Z') {
          octx.fillStyle = 'rgba(14, 165, 233, 0.11)';
          octx.fillRect(x, y, TILE, TILE);
        }
      }
    }

    appState.staticMapCanvas = off;
    appState.staticMapKey = key;
    return off;
  }

  /**
   * 与服务端完全一致的圆-矩形墙壁滑墙碰撞，用于本人 0 延迟客户端预测
   */
  function resolveLocalWallCollisions(pos, grid) {
    const r = PLAYER_R;
    const centerCol = Math.floor(pos.rx / TILE);
    const centerRow = Math.floor(pos.ry / TILE);

    for (let row = centerRow - 1; row <= centerRow + 1; row++) {
      if (row < 0 || row >= ROWS) continue;
      for (let col = centerCol - 1; col <= centerCol + 1; col++) {
        if (col < 0 || col >= COLS) continue;
        if (grid[row][col] !== '#') continue;

        const rx = col * TILE;
        const ry = row * TILE;
        const closestX = pos.rx < rx ? rx : pos.rx > rx + TILE ? rx + TILE : pos.rx;
        const closestY = pos.ry < ry ? ry : pos.ry > ry + TILE ? ry + TILE : pos.ry;
        const dx = pos.rx - closestX;
        const dy = pos.ry - closestY;
        const distSq = dx * dx + dy * dy;

        if (distSq < r * r && distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const overlap = r - dist;
          pos.rx += (dx / dist) * overlap;
          pos.ry += (dy / dist) * overlap;
        }
      }
    }

    if (pos.rx < r) pos.rx = r;
    if (pos.rx > LOGIC_W - r) pos.rx = LOGIC_W - r;
    if (pos.ry < r) pos.ry = r;
    if (pos.ry > LOGIC_H - r) pos.ry = LOGIC_H - r;
  }

  function drawGameWorld(dt, timeSec) {
    const meta = appState.levelMeta;
    const snap = appState.snapshot;
    const grid = meta.grid;

    // 1. 直接贴上离屏缓存的静态底图（地板、墙、深渊、出生区、扫描底色）
    const staticBg = ensureStaticMapCache(meta);
    ctx.drawImage(staticBg, 0, 0);

    // 仅重绘动态变化机关格（定时尖刺 T、双人踏板 A/B、终点大门 G）
    const spikePhase = snap ? snap.spikePhase : 'SAFE';
    const doorUnlocked = snap ? snap.doorUnlocked : false;
    const plateAActive = snap ? snap.plateAActive : false;
    const plateBActive = snap ? snap.plateBActive : false;

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const ch = grid[r][c];
        if (ch !== 'T' && ch !== 'A' && ch !== 'B' && ch !== 'G') continue;
        const x = c * TILE;
        const y = r * TILE;

        if (ch === 'T') {
          // 定时尖刺 (SAFE 灰孔 -> WARN 黄闪 -> ACTIVE 红刺)
          ctx.fillStyle = '#1b243b';
          ctx.fillRect(x + 3, y + 3, TILE - 6, TILE - 6);

          if (spikePhase === 'SAFE') {
            ctx.fillStyle = '#475569';
            for (const [ox, oy] of [[12, 12], [28, 12], [12, 28], [28, 28]]) {
              ctx.beginPath();
              ctx.arc(x + ox, y + oy, 3.2, 0, Math.PI * 2);
              ctx.fill();
            }
          } else if (spikePhase === 'WARN') {
            const blink = Math.sin(timeSec * 24) > 0;
            ctx.fillStyle = blink ? 'rgba(250, 204, 21, 0.45)' : 'rgba(250, 204, 21, 0.16)';
            ctx.fillRect(x + 3, y + 3, TILE - 6, TILE - 6);
            ctx.strokeStyle = '#facc15';
            ctx.lineWidth = 2;
            ctx.strokeRect(x + 4, y + 4, TILE - 8, TILE - 8);
          } else {
            ctx.fillStyle = 'rgba(239, 68, 68, 0.26)';
            ctx.fillRect(x + 2, y + 2, TILE - 4, TILE - 4);
            ctx.fillStyle = '#ef4444';
            for (const [ox, oy] of [[12, 13], [28, 13], [12, 29], [28, 29]]) {
              ctx.beginPath();
              ctx.moveTo(x + ox, y + oy - 7);
              ctx.lineTo(x + ox - 5.5, y + oy + 5);
              ctx.lineTo(x + ox + 5.5, y + oy + 5);
              ctx.closePath();
              ctx.fill();
            }
          }
        } else if (ch === 'A' || ch === 'B') {
          // 双人联动机关踏板 A / B
          const active = ch === 'A' ? plateAActive : plateBActive;
          ctx.fillStyle = active ? 'rgba(34, 197, 94, 0.32)' : 'rgba(56, 189, 248, 0.14)';
          ctx.fillRect(x + 4, y + 4, TILE - 8, TILE - 8);
          ctx.strokeStyle = active ? '#4ade80' : '#38bdf8';
          ctx.lineWidth = active ? 3 : 2;
          ctx.strokeRect(x + 5, y + 5, TILE - 10, TILE - 10);

          ctx.fillStyle = active ? '#bbf7d0' : '#7dd3fc';
          ctx.font = '900 17px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ch, x + TILE / 2, y + TILE / 2 + 1);
        } else if (ch === 'G') {
          // 终点大门 G
          if (doorUnlocked) {
            const pulse = 0.26 + 0.12 * Math.sin(timeSec * 5);
            ctx.fillStyle = `rgba(34, 197, 94, ${pulse})`;
            ctx.fillRect(x, y, TILE, TILE);
            ctx.strokeStyle = '#4ade80';
            ctx.lineWidth = 2;
            ctx.strokeRect(x + 2, y + 2, TILE - 4, TILE - 4);
          } else {
            ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
            ctx.fillRect(x, y, TILE, TILE);
            ctx.strokeStyle = '#f87171';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(x + 4, y + 12);
            ctx.lineTo(x + TILE - 4, y + 12);
            ctx.moveTo(x + 4, y + 28);
            ctx.lineTo(x + TILE - 4, y + 28);
            ctx.stroke();
          }
        } else if (ch === 'Z') {
          // 扫描圈地板高亮底色
          ctx.fillStyle = 'rgba(14, 165, 233, 0.11)';
          ctx.fillRect(x, y, TILE, TILE);
        }
      }
    }

    // 大门文字标签与 A/B 解锁进度条
    ctx.save();
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = doorUnlocked ? '#86efac' : '#fca5a5';
    ctx.fillText(doorUnlocked ? '▼ 终点大门 (已开启) ▼' : '🔒 终点大门 (需2人同踩 A + B)', 400, 32);

    if (snap && !doorUnlocked && snap.doorProgress > 0) {
      const bw = 140;
      const bh = 7;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.fillRect(400 - bw / 2, 82, bw, bh);
      ctx.fillStyle = '#4ade80';
      ctx.fillRect(400 - bw / 2, 82, bw * snap.doorProgress, bh);
    }
    ctx.restore();

    // 2. 绘制中央同心扫描圈雷达特效 (Z 区域包围盒)
    if (meta.scanBounds) {
      const sb = meta.scanBounds;
      const cd = snap ? snap.scanCooldown : 0;
      const prog = snap ? snap.scanProgress : 0;
      const occ = snap ? snap.scanOccupancy : 0;
      const req = snap ? snap.scanRequired : meta.scanRequired;

      ctx.save();
      ctx.strokeStyle = cd > 0 ? 'rgba(148, 163, 184, 0.35)' : 'rgba(56, 189, 248, 0.75)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = -timeSec * 24;
      ctx.strokeRect(sb.x + 3, sb.y + 3, sb.w - 6, sb.h - 6);
      ctx.setLineDash([]);

      // 同心圆环
      const maxR = Math.min(sb.w, sb.h) * 0.44;
      ctx.beginPath();
      ctx.arc(sb.cx, sb.cy, maxR, 0, Math.PI * 2);
      ctx.strokeStyle = cd > 0 ? 'rgba(100, 116, 139, 0.35)' : 'rgba(56, 189, 248, 0.45)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // 扫描蓄力进度圆弧
      if (prog > 0 && cd <= 0) {
        ctx.beginPath();
        ctx.arc(sb.cx, sb.cy, maxR + 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 5;
        ctx.stroke();
      }

      ctx.font = 'bold 11.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (cd > 0) {
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(`扫描冷却 ${cd.toFixed(1)}s`, sb.cx, sb.cy);
      } else {
        ctx.fillStyle = occ >= req ? '#7dd3fc' : '#bae6fd';
        ctx.fillText(`同心扫描圈 (${occ}/${req}人)`, sb.cx, sb.cy);
      }
      ctx.restore();
    }

    if (!snap) return;

    // 3. 绘制地面拾取物：普通金币 C、暗标水晶、道具 M/D、高分王冠 K
    // 3.1 普通金币
    for (const coin of snap.coins) {
      if (coin.collected) continue;
      const bob = Math.sin(timeSec * 4 + coin.x) * 2;
      ctx.save();
      ctx.beginPath();
      ctx.arc(coin.x, coin.y + bob, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = '#facc15';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fef08a';
      ctx.stroke();
      ctx.fillStyle = '#854d0e';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('$', coin.x, coin.y + bob + 0.5);
      ctx.restore();
    }

    // 3.2 暗标水晶（仅 isMyTeamCrystal === true 绘制璀璨金光特效，否则显示无光泽普通神秘灰紫水晶）
    for (const cr of snap.crystals) {
      if (cr.collected) continue;
      const bob = Math.sin(timeSec * 3.5 + cr.y) * 2.5;
      ctx.save();
      ctx.translate(cr.x, cr.y + bob);

      if (cr.isMyTeamCrystal) {
        // 己方暗标水晶：耀眼金色光环 + 旋转星芒
        const glowR = 17 + Math.sin(timeSec * 6) * 2.5;
        const grad = ctx.createRadialGradient(0, 0, 3, 0, 0, glowR);
        grad.addColorStop(0, 'rgba(250, 204, 21, 0.85)');
        grad.addColorStop(1, 'rgba(250, 204, 21, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, glowR, 0, Math.PI * 2);
        ctx.fill();

        // 菱形金晶
        ctx.beginPath();
        ctx.moveTo(0, -12);
        ctx.lineTo(9, 0);
        ctx.lineTo(0, 12);
        ctx.lineTo(-9, 0);
        ctx.closePath();
        ctx.fillStyle = '#fde047';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      } else {
        // 非己方水晶：无光泽神秘暗灰紫棱晶（不暴露具体阵营）
        ctx.beginPath();
        ctx.moveTo(0, -11);
        ctx.lineTo(8.5, 0);
        ctx.lineTo(0, 11);
        ctx.lineTo(-8.5, 0);
        ctx.closePath();
        ctx.fillStyle = '#64748b';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#94a3b8';
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3.3 搅局道具：烟雾弹 M / 伪装卡 D
    for (const it of snap.items) {
      if (it.collected) continue;
      const bob = Math.cos(timeSec * 4 + it.x) * 2;
      ctx.save();
      ctx.translate(it.x, it.y + bob);
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(-11, -11, 22, 22, 6) : ctx.rect(-11, -11, 22, 22);
      ctx.fillStyle = it.type === 'SMOKE' ? '#0ea5e9' : '#a855f7';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#f8fafc';
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(it.type === 'SMOKE' ? 'M' : 'D', 0, 1);
      ctx.restore();
    }

    // 3.4 第 3 关高分王冠底座与地面王冠 K
    if (snap.crown && snap.crown.existsOnMap) {
      if (!snap.crown.spawned) {
        ctx.save();
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(snap.crown.x, snap.crown.y, 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(250, 204, 21, 0.75)';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('👑即将刷新', snap.crown.x, snap.crown.y + 4);
        ctx.restore();
      } else if (snap.crown.onGround) {
        const alpha = snap.crown.cooldown ? (Math.sin(timeSec * 22) > 0 ? 0.45 : 0.85) : 1;
        drawCrownIcon(snap.crown.x, snap.crown.y + Math.sin(timeSec * 5) * 2.5, 1.25, alpha);
      }
    }

    // 4. 绘制浓雾底层氛围光晕
    for (const smk of snap.smokes) {
      ctx.save();
      const grad = ctx.createRadialGradient(smk.x, smk.y, 18, smk.x, smk.y, smk.radius);
      grad.addColorStop(0, 'rgba(51, 65, 85, 0.88)');
      grad.addColorStop(0.75, 'rgba(71, 85, 105, 0.76)');
      grad.addColorStop(1, 'rgba(71, 85, 105, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(smk.x, smk.y, smk.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(smk.x, smk.y, smk.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 5. 绘制推搡 110° 扇形白色冲击波动画
    for (let i = appState.pushWaves.length - 1; i >= 0; i--) {
      const w = appState.pushWaves[i];
      w.age += dt;
      if (w.age >= w.maxAge) {
        appState.pushWaves.splice(i, 1);
        continue;
      }
      const k = w.age / w.maxAge;
      const curR = 16 + (w.radius - 16) * (0.35 + 0.65 * k);
      const half = (55 * Math.PI) / 180;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(w.x, w.y);
      ctx.arc(w.x, w.y, curR, w.angle - half, w.angle + half);
      ctx.closePath();
      ctx.fillStyle = `rgba(255, 255, 255, ${(1 - k) * 0.34})`;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(w.x, w.y, curR, w.angle - half, w.angle + half);
      ctx.strokeStyle = `rgba(255, 255, 255, ${(1 - k) * 0.85})`;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    // 6. 客户端 0 延迟移动预测（本人）+ 平滑插值（他人）并绘制角色
    const remoteLerpK = 1 - Math.exp(-18 * dt);
    const kbLerpK = 1 - Math.exp(-26 * dt);
    const activeIds = new Set();

    for (const p of snap.players) {
      activeIds.add(p.id);
      let rp = appState.renderPlayers.get(p.id);
      if (!rp) {
        rp = { rx: p.x, ry: p.y, rAngle: p.facingAngle };
        appState.renderPlayers.set(p.id, rp);
      } else if (p.isSelf && !p.escaped && !p.respawning && !p.knockback) {
        // 本人角色：本地立即预测位移与滑墙，消除跨国延迟带来的粘滞感
        const ix = appState.curInputX;
        const iy = appState.curInputY;
        const inputMag = Math.hypot(ix, iy);
        if (inputMag > 0.01) {
          const speed = p.hasCrown ? BASE_SPEED * CROWN_SPEED_MULT : BASE_SPEED;
          rp.rx += ix * speed * dt;
          rp.ry += iy * speed * dt;
          rp.rAngle = Math.atan2(iy, ix);
          resolveLocalWallCollisions(rp, grid);
        } else {
          rp.rAngle = p.facingAngle;
        }

        // 按实时 RTT 动态计算合理预测超前量，避免 200~350ms 跨海延迟下出现回拉感
        const rttSec = Math.min(0.45, Math.max(0.06, (appState.pingMs || 180) / 1000));
        const allowedLead = Math.max(22, rttSec * BASE_SPEED + 14);
        const snapThreshold = Math.max(115, allowedLead + 60);

        const err = Math.hypot(p.x - rp.rx, p.y - rp.ry);
        if (err > snapThreshold) {
          rp.rx = p.x;
          rp.ry = p.y;
        } else if (inputMag <= 0.01) {
          const settleK = 1 - Math.exp(-12 * dt);
          rp.rx += (p.x - rp.rx) * settleK;
          rp.ry += (p.y - rp.ry) * settleK;
        } else if (err > allowedLead) {
          const softK = 1 - Math.exp(-3.5 * dt);
          rp.rx += (p.x - rp.rx) * softK;
          rp.ry += (p.y - rp.ry) * softK;
        }
      } else {
        // 其他玩家或本人被击退时：结合速度外推(Dead Reckoning，最多外推160ms)消除跨国丢包顿卡
        const sinceSnap = Math.min(0.16, Math.max(0, (performance.now() - appState.lastSnapRecvAt) / 1000));
        const predTarget = {
          rx: p.x + (p.vx || 0) * sinceSnap,
          ry: p.y + (p.vy || 0) * sinceSnap
        };
        if (p.vx || p.vy) {
          resolveLocalWallCollisions(predTarget, grid);
        }
        const jump = Math.hypot(predTarget.rx - rp.rx, predTarget.ry - rp.ry);
        const k = p.knockback ? kbLerpK : remoteLerpK;
        if (jump > 110) {
          rp.rx = predTarget.rx;
          rp.ry = predTarget.ry;
        } else {
          rp.rx += (predTarget.rx - rp.rx) * k;
          rp.ry += (predTarget.ry - rp.ry) * k;
        }
        rp.rAngle = p.facingAngle;
      }

      if (p.escaped) continue;

      if (p.respawning) {
        // 重生读秒虚影提示（仅本人清晰提示）
        if (p.isSelf) {
          ctx.save();
          ctx.fillStyle = 'rgba(248, 113, 113, 0.9)';
          ctx.font = 'bold 12px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(`重生中 ${p.respawnLeft}s...`, rp.rx, rp.ry);
          ctx.restore();
        }
        continue;
      }

      // 无敌闪烁
      if (p.invuln && Math.sin(timeSec * 32) > 0.25) {
        ctx.save();
        ctx.globalAlpha = 0.45;
        drawSinglePlayer(p, rp, snap.self);
        ctx.restore();
      } else {
        drawSinglePlayer(p, rp, snap.self);
      }
    }

    for (const oldId of appState.renderPlayers.keys()) {
      if (!activeIds.has(oldId)) appState.renderPlayers.delete(oldId);
    }

    // 7. 粒子与飘字特效渲染
    for (let i = appState.particles.length - 1; i >= 0; i--) {
      const pt = appState.particles[i];
      pt.age += dt;
      if (pt.age >= pt.maxAge) {
        appState.particles.splice(i, 1);
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      const alpha = 1 - pt.age / pt.maxAge;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (let i = appState.floatTexts.length - 1; i >= 0; i--) {
      const ft = appState.floatTexts[i];
      ft.age += dt;
      if (ft.age >= ft.maxAge) {
        appState.floatTexts.splice(i, 1);
        continue;
      }
      const k = ft.age / ft.maxAge;
      ctx.save();
      ctx.globalAlpha = 1 - k * k;
      ctx.font = '900 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = 'rgba(11, 16, 32, 0.9)';
      ctx.lineWidth = 3;
      ctx.strokeText(ft.text, ft.x, ft.y - k * 26);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y - k * 26);
      ctx.restore();
    }
  }

  function drawSinglePlayer(p, rp, selfData) {
    const x = rp.rx;
    const y = rp.ry;

    ctx.save();

    // 本人脚下定位光圈（在浓雾中也只有自己知道自己在哪）
    if (p.isSelf) {
      ctx.beginPath();
      ctx.arc(x, y, PLAYER_R + 5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 底部柔和投影
    ctx.beginPath();
    ctx.ellipse(x, y + PLAYER_R - 1, PLAYER_R * 0.85, 5, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fill();

    // 角色圆球主体（浓雾内统一变为深灰色无名圆球）
    ctx.beginPath();
    ctx.arc(x, y, PLAYER_R, 0, Math.PI * 2);
    ctx.fillStyle = p.inSmoke ? '#475569' : p.avatarColor;
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = p.inSmoke ? '#94a3b8' : '#ffffff';
    ctx.stroke();

    // 雾外才绘制灵动转动眼睛、头顶昵称、王冠与快捷表情气泡
    if (!p.inSmoke) {
      const fx = Math.cos(rp.rAngle);
      const fy = Math.sin(rp.rAngle);
      const px = -fy;
      const py = fx;

      for (const side of [-1, 1]) {
        const ex = x + fx * 4.2 + px * side * 4.4;
        const ey = y + fy * 4.2 + py * side * 4.4;
        ctx.beginPath();
        ctx.arc(ex, ey, 3.3, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(ex + fx * 1.3, ey + fy * 1.3, 1.7, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
      }

      // 头顶王冠
      if (p.hasCrown) {
        drawCrownIcon(x, y - PLAYER_R - 11, 0.95, 1);
      }

      // 本人伪装卡已激活专属私密小角标
      if (p.isSelf && selfData && selfData.disguiseActive) {
        ctx.font = '12px sans-serif';
        ctx.fillText('🎭', x + PLAYER_R + 6, y - 6);
      }

      // 头顶昵称
      if (p.displayName) {
        const nameY = p.hasCrown ? y - PLAYER_R - 22 : y - PLAYER_R - 8;
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeStyle = 'rgba(11, 16, 32, 0.92)';
        ctx.lineWidth = 3;
        ctx.strokeText(p.displayName, x, nameY);
        ctx.fillStyle = p.isSelf ? '#7dd3fc' : '#f8fafc';
        ctx.fillText(p.displayName, x, nameY);
      }

      // 快捷表情气泡
      if (p.emote && EMOTE_MAP[p.emote]) {
        const bx = x + 16;
        const by = y - 18;
        ctx.beginPath();
        ctx.arc(bx, by, 11, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#0f172a';
        ctx.stroke();

        ctx.font = '13px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(EMOTE_MAP[p.emote], bx, by + 1);
      }
    }

    ctx.restore();
  }

  function drawCrownIcon(x, y, scale = 1, alpha = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(-9, 6);
    ctx.lineTo(-10, -5);
    ctx.lineTo(-4, 0);
    ctx.lineTo(0, -8);
    ctx.lineTo(4, 0);
    ctx.lineTo(10, -5);
    ctx.lineTo(9, 6);
    ctx.closePath();
    ctx.fillStyle = '#facc15';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();
  }

  // ======================== 10. 键鼠与手机触屏双端输入控制 ========================
  function computeAndSendMovement() {
    let dx = 0;
    let dy = 0;

    if (appState.joyActive) {
      dx = appState.joyDx;
      dy = appState.joyDy;
    } else {
      const k = appState.keys;
      if (k.has('KeyW') || k.has('ArrowUp')) dy -= 1;
      if (k.has('KeyS') || k.has('ArrowDown')) dy += 1;
      if (k.has('KeyA') || k.has('ArrowLeft')) dx -= 1;
      if (k.has('KeyD') || k.has('ArrowRight')) dx += 1;
      const len = Math.hypot(dx, dy);
      if (len > 1) {
        dx /= len;
        dy /= len;
      }
    }

    appState.curInputX = dx;
    appState.curInputY = dy;

    // 量化到 2 位小数并做 20Hz(50ms) 上行节流，防止手机 120Hz 摇杆滑动洪泛堵死跨国链路；
    // 启停与大幅变向(差值>0.35) 0 延迟立即发送，保证操控零滞后
    const qx = Math.round(dx * 50) / 50;
    const qy = Math.round(dy * 50) / 50;
    const diff = Math.hypot(qx - appState.lastSentDx, qy - appState.lastSentDy);
    if (diff < 0.02 && (qx !== 0 || qy !== 0 || (appState.lastSentDx === 0 && appState.lastSentDy === 0))) {
      return;
    }

    const now = performance.now();
    const isStopOrStart =
      (qx === 0 && qy === 0 && (appState.lastSentDx !== 0 || appState.lastSentDy !== 0)) ||
      (appState.lastSentDx === 0 && appState.lastSentDy === 0 && (qx !== 0 || qy !== 0));
    const urgent = isStopOrStart || diff > 0.35;

    const flushInput = () => {
      if (appState.pendingInputTimer) {
        clearTimeout(appState.pendingInputTimer);
        appState.pendingInputTimer = null;
      }
      appState.lastSentDx = Math.round(appState.curInputX * 50) / 50;
      appState.lastSentDy = Math.round(appState.curInputY * 50) / 50;
      appState.lastInputSendAt = performance.now();
      socket.emit('playerInput', { dx: appState.lastSentDx, dy: appState.lastSentDy });
    };

    if (urgent || now - appState.lastInputSendAt >= 50) {
      flushInput();
    } else if (!appState.pendingInputTimer) {
      appState.pendingInputTimer = setTimeout(flushInput, 50 - (now - appState.lastInputSendAt));
    }
  }

  /**
   * 推搡 0ms 本地瞬发反馈（波纹 + 音效立刻响应，服务端权威判定正常生效）
   */
  function sendPushWithLocalFeedback() {
    sfx.ensure();
    const snap = appState.snapshot;
    if (appState.screen === 'game' && snap && snap.state === 'PLAYING' && snap.self.pushCooldown <= 0.05) {
      const me = snap.players.find(p => p.isSelf);
      if (me && !me.escaped && !me.respawning) {
        const rp = appState.renderPlayers.get(me.id);
        appState.lastLocalPushAt = performance.now();
        sfx.play('push');
        appState.pushWaves.push({
          x: rp ? rp.rx : me.x,
          y: rp ? rp.ry : me.y,
          angle: rp ? rp.rAngle : me.facingAngle,
          radius: 65,
          age: 0,
          maxAge: 0.26
        });
      }
    }
    socket.emit('playerAction', { type: 'push' });
  }

  // 键盘监听
  window.addEventListener('keydown', (e) => {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    sfx.ensure();

    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
      appState.keys.add(e.code);
      computeAndSendMovement();
    } else if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) sendPushWithLocalFeedback();
    } else if (e.code === 'KeyE') {
      e.preventDefault();
      if (!e.repeat) socket.emit('playerAction', { type: 'useItem' });
    } else if (['Digit1', 'Digit2', 'Digit3', 'Digit4'].includes(e.code)) {
      const num = e.code.replace('Digit', '');
      socket.emit('playerAction', { type: 'emote', emote: num });
    }
  });

  window.addEventListener('keyup', (e) => {
    if (appState.keys.delete(e.code)) {
      computeAndSendMovement();
    }
  });

  window.addEventListener('blur', () => {
    appState.keys.clear();
    resetJoystick();
    computeAndSendMovement();
  });

  // 左下角 360° 虚拟摇杆（Pointer Events 多指独立追踪）
  const joyZone = $('joystick-zone');
  const joyBase = $('joystick-base');
  const joyStick = $('joystick-stick');

  function updateJoystickByPoint(clientX, clientY) {
    const rect = joyBase.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.36;

    // 当手机处于竖屏自动 90° 顺时针横屏旋转模式时，将屏幕触摸偏移精准映射回横屏局部坐标系
    let dx;
    let dy;
    if (appState.isRotatedLandscape) {
      dx = clientY - cy;
      dy = -(clientX - cx);
    } else {
      dx = clientX - cx;
      dy = clientY - cy;
    }
    const dist = Math.hypot(dx, dy);

    let clampedX = dx;
    let clampedY = dy;
    if (dist > maxR) {
      clampedX = (dx / dist) * maxR;
      clampedY = (dy / dist) * maxR;
    }

    joyStick.style.transform = `translate(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px)`;

    if (dist < 5) {
      appState.joyDx = 0;
      appState.joyDy = 0;
    } else {
      const norm = Math.min(1, dist / maxR);
      appState.joyDx = (dx / dist) * norm;
      appState.joyDy = (dy / dist) * norm;
    }
    computeAndSendMovement();
  }

  function resetJoystick() {
    appState.joyActive = false;
    appState.joyPointerId = null;
    appState.joyDx = 0;
    appState.joyDy = 0;
    joyStick.style.transform = 'translate(0px, 0px)';
    computeAndSendMovement();
  }

  joyZone.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sfx.ensure();
    appState.joyActive = true;
    appState.joyPointerId = e.pointerId;
    if (joyZone.setPointerCapture) {
      try { joyZone.setPointerCapture(e.pointerId); } catch (_) {}
    }
    updateJoystickByPoint(e.clientX, e.clientY);
  });

  joyZone.addEventListener('pointermove', (e) => {
    if (!appState.joyActive || e.pointerId !== appState.joyPointerId) return;
    e.preventDefault();
    updateJoystickByPoint(e.clientX, e.clientY);
  });

  joyZone.addEventListener('pointerup', (e) => {
    if (e.pointerId === appState.joyPointerId) resetJoystick();
  });

  joyZone.addEventListener('pointercancel', (e) => {
    if (e.pointerId === appState.joyPointerId) resetJoystick();
  });

  // 右下角【推搡】与【道具】触屏按钮（同时兼容 pointerdown 零延迟触控与合成 click）
  let lastPushTrig = 0;
  const triggerPushBtn = (e) => {
    if (e.cancelable) e.preventDefault();
    const now = performance.now();
    if (now - lastPushTrig < 120) return;
    lastPushTrig = now;
    sendPushWithLocalFeedback();
  };
  $('btn-touch-push').addEventListener('pointerdown', triggerPushBtn);
  $('btn-touch-push').addEventListener('click', triggerPushBtn);

  let lastItemTrig = 0;
  const triggerItemBtn = (e) => {
    if (e.cancelable) e.preventDefault();
    const now = performance.now();
    if (now - lastItemTrig < 120) return;
    lastItemTrig = now;
    sfx.ensure();
    socket.emit('playerAction', { type: 'useItem' });
  };
  $('btn-touch-item').addEventListener('pointerdown', triggerItemBtn);
  $('btn-touch-item').addEventListener('click', triggerItemBtn);

  // 表情按钮
  document.querySelectorAll('.emote-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      sfx.ensure();
      socket.emit('playerAction', { type: 'emote', emote: btn.dataset.emote });
    });
  });

  // ======================== 11. 按钮与表单事件绑定 ========================
  $('dismiss-orient-btn').addEventListener('click', () => {
    $('orientation-tip').classList.add('dismissed');
    setTimeout(resizeCanvas, 60);
  });

  // 顶部栏一键全屏/横竖屏切换按钮（Android 支持原生全屏锁横屏，iOS/微信支持 90° 旋转横屏自由切换）
  const fsLandBtn = $('btn-fullscreen-land');
  if (fsLandBtn) {
    fsLandBtn.addEventListener('click', async () => {
      sfx.ensure();
      const isPortraitPhone = window.innerWidth <= 900 && window.innerHeight > window.innerWidth;
      if (isPortraitPhone) {
        // 先尝试原生全屏 + 锁定物理横屏；不支持时在自动 90° 横屏与竖屏间切换
        let lockedNative = false;
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          try {
            await document.documentElement.requestFullscreen();
            if (screen.orientation && screen.orientation.lock) {
              await screen.orientation.lock('landscape');
              lockedNative = true;
            }
          } catch (_) {
            // iOS Safari / 微信浏览器不支持锁屏，优雅降级为 CSS 90° 横屏切换
          }
        }
        if (!lockedNative) {
          appState.autoLandscapeDisabled = !appState.autoLandscapeDisabled;
          showToast(appState.autoLandscapeDisabled ? '已切回竖屏视图' : '已切换为满屏横屏模式（请横握手机）');
        }
        resizeCanvas();
      } else {
        try {
          if (document.fullscreenElement) {
            await document.exitFullscreen();
          } else if (document.documentElement.requestFullscreen) {
            await document.documentElement.requestFullscreen();
          }
        } catch (_) {}
        setTimeout(resizeCanvas, 120);
      }
    });
  }

  // 实时网络延迟探测（每 3 秒测一次真实 RTT）
  function measurePing() {
    if (!socket.connected) return;
    const sentAt = performance.now();
    socket.emit('pingCheck', sentAt, () => {
      const rtt = Math.max(1, Math.round(performance.now() - sentAt));
      appState.pingMs = rtt;
      const el = $('hud-ping');
      if (el) {
        el.textContent = `${rtt}ms`;
        el.className = 'hud-ping ' + (rtt < 110 ? 'good' : rtt < 230 ? 'warn' : 'bad');
      }
    });
  }
  setInterval(measurePing, 3000);
  socket.on('connect', () => setTimeout(measurePing, 300));

  document.querySelectorAll('.btn-mute-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      sfx.toggleMute();
      updateMuteButtons();
    });
  });

  // 创建普通多人房间（默认关闭 AI）
  $('btn-create-room').addEventListener('click', () => {
    sfx.ensure();
    const name = getNickname();
    socket.emit('createRoom', {
      name,
      sessionToken: appState.sessionToken || undefined,
      soloDebug: false
    }, (res) => {
      if (!res || !res.ok) {
        showToast((res && res.error) || '创建房间失败', true);
        return;
      }
      saveSession(res.roomCode, res.playerId, res.sessionToken);
      history.replaceState(null, '', `?room=${res.roomCode}`);
      showScreen('lobby');
    });
  });

  // 单人调试快捷按钮（自动创建房间并补齐 2 个简单 AI 机器人）
  $('btn-solo-debug').addEventListener('click', () => {
    sfx.ensure();
    const name = getNickname();
    socket.emit('createRoom', {
      name,
      sessionToken: appState.sessionToken || undefined,
      soloDebug: true
    }, (res) => {
      if (!res || !res.ok) {
        showToast((res && res.error) || '启动单人调试失败', true);
        return;
      }
      saveSession(res.roomCode, res.playerId, res.sessionToken);
      history.replaceState(null, '', `?room=${res.roomCode}`);
      showScreen('lobby');
      showToast('🤖 已自动补齐 2 个 AI 机器人，点击“开始游戏”即可单人试玩！');
    });
  });

  // 加入好友房间
  function doJoinRoom(codeInput) {
    sfx.ensure();
    const code = String(codeInput || $('room-code-input').value || '').trim().toUpperCase();
    if (code.length < 4) {
      showToast('请输入 6 位有效房间号', true);
      return;
    }
    const name = getNickname();
    socket.emit('joinRoom', {
      roomCode: code,
      name,
      sessionToken: appState.sessionToken || undefined
    }, (res) => {
      if (!res || !res.ok) {
        showToast((res && res.error) || '加入房间失败', true);
        return;
      }
      saveSession(res.roomCode, res.playerId, res.sessionToken);
      history.replaceState(null, '', `?room=${res.roomCode}`);
      if (res.state === 'LOBBY') {
        showScreen('lobby');
      }
    });
  }

  $('btn-join-room').addEventListener('click', () => doJoinRoom());
  $('room-code-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doJoinRoom();
  });

  // 大厅操作
  $('btn-leave-room').addEventListener('click', () => {
    socket.emit('leaveRoom');
    clearSession();
    history.replaceState(null, '', window.location.pathname);
    showScreen('entry');
  });

  $('btn-copy-link').addEventListener('click', () => {
    const url = `${window.location.origin}${window.location.pathname}?room=${appState.roomCode}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => {
        showToast(`邀请链接已复制（房间号 ${appState.roomCode}）`);
      }).catch(() => {
        showToast(`房间号：${appState.roomCode}`);
      });
    } else {
      showToast(`房间号：${appState.roomCode}`);
    }
  });

  $('chk-solo-bots').addEventListener('change', (e) => {
    socket.emit('toggleSoloBots', { enabled: e.target.checked });
  });

  $('btn-auto-balance').addEventListener('click', () => {
    socket.emit('updateTeamConfig', { autoBalance: true });
  });

  $('btn-custom-2team').addEventListener('click', () => {
    const total = appState.lobbyData ? appState.lobbyData.players.length : 3;
    const a = Math.ceil(total / 2);
    const b = Math.max(1, total - a);
    socket.emit('updateTeamConfig', { autoBalance: false, teamConfig: [a, b] });
  });

  $('btn-custom-3team').addEventListener('click', () => {
    const total = appState.lobbyData ? appState.lobbyData.players.length : 6;
    if (total < 6) {
      showToast('6~8 人房间才可启用 3 阵营混战模式', true);
      return;
    }
    const base = Math.floor(total / 3);
    const rem = total - base * 3;
    const cfg = [base + (rem > 0 ? 1 : 0), base + (rem > 1 ? 1 : 0), base];
    socket.emit('updateTeamConfig', { autoBalance: false, teamConfig: cfg });
  });

  $('btn-start-game').addEventListener('click', () => {
    sfx.ensure();
    socket.emit('startGame', {}, (res) => {
      if (res && !res.ok) {
        showToast(res.error || '无法开局', true);
      }
    });
  });

  // 终局投票操作
  $('btn-lone-wolf').addEventListener('click', () => {
    if (appState.voteSubmitted) return;
    appState.voteLoneWolf = !appState.voteLoneWolf;
    if (appState.voteLoneWolf) {
      appState.voteSelected.clear();
    }
    refreshVoteCardsUI();
  });

  $('btn-submit-vote').addEventListener('click', () => {
    if (appState.voteSubmitted) return;
    sfx.ensure();
    socket.emit('submitVote', {
      isLoneWolf: appState.voteLoneWolf,
      selectedIds: Array.from(appState.voteSelected)
    }, (res) => {
      if (res && res.ok) {
        appState.voteSubmitted = true;
        refreshVoteCardsUI();
        showToast('✅ 已秘密提交认亲名单！');
      }
    });
  });

  // 终局结算后按钮
  $('btn-play-again').addEventListener('click', () => {
    socket.emit('playAgain', { backToLobby: false }, (res) => {
      if (res && !res.ok) showToast(res.error || '操作失败', true);
    });
  });

  $('btn-back-lobby').addEventListener('click', () => {
    socket.emit('playAgain', { backToLobby: true }, (res) => {
      if (res && !res.ok) showToast(res.error || '操作失败', true);
    });
  });

  // ======================== 12. Socket 服务端消息监听 ========================
  socket.on('connect', () => {
    // 若当前标签页曾加入过房间（刷新或短时断线），自动尝试无感重连
    if (appState.roomCode && appState.sessionToken) {
      const savedName = localStorage.getItem('st_nickname') || '神秘队友';
      socket.emit('joinRoom', {
        roomCode: appState.roomCode,
        name: savedName,
        sessionToken: appState.sessionToken
      }, (res) => {
        if (res && res.ok && res.reconnected) {
          showToast('⚡ 已自动重连回房间！');
        } else if (res && !res.ok) {
          clearSession();
        }
      });
    }
  });

  socket.on('lobbyState', (data) => {
    showScreen('lobby');
    renderLobby(data);
  });

  socket.on('roundIntro', (payload) => {
    showRoundIntroOverlay(payload);
  });

  socket.on('phaseChange', (payload) => {
    if (payload.levelMeta) appState.levelMeta = payload.levelMeta;
    if (payload.state === 'PLAYING') {
      showScreen('game');
      $('overlay-intro').classList.add('hidden');
      $('overlay-round-result').classList.add('hidden');
      resizeCanvas();
    }
  });

  socket.on('gameState', (snap) => {
    if (appState.screen !== 'game') {
      showScreen('game');
    }
    $('overlay-intro').classList.add('hidden');
    $('overlay-round-result').classList.add('hidden');

    appState.snapshot = snap;
    appState.lastSnapRecvAt = performance.now();
    updateHUDFromSnapshot(snap);
    consumeServerEvents(snap.events);
  });

  socket.on('roundResult', (payload) => {
    showRoundResultOverlay(payload);
  });

  socket.on('deductionStart', (payload) => {
    renderDeductionVote(payload);
  });

  socket.on('voteProgress', (payload) => {
    if (appState.screen === 'vote') {
      $('vote-progress-text').textContent = `已提交 ${payload.submittedCount} / ${payload.totalPlayers} 人`;
    }
  });

  socket.on('finalResult', (data) => {
    renderFinalResult(data);
  });

  socket.on('reconnectSync', (payload) => {
    if (payload.levelMeta) appState.levelMeta = payload.levelMeta;
    if (payload.state === 'ROUND_INTRO') {
      showRoundIntroOverlay(payload);
    } else if (payload.state === 'PLAYING') {
      showScreen('game');
      $('overlay-intro').classList.add('hidden');
      $('overlay-round-result').classList.add('hidden');
      applyPrivateIdentityHUD(payload.myTeam, payload.patternText, payload.mySideQuest);
      resizeCanvas();
    } else if (payload.state === 'ROUND_RESULT' && payload.roundSummary) {
      showRoundResultOverlay(payload);
    } else if (payload.state === 'DEDUCTION_VOTE') {
      renderDeductionVote(payload);
    }
  });

  // Intro / RoundResult / Vote 本地平滑秒表递减显示
  setInterval(() => {
    for (const id of ['intro-timer', 'rr-timer', 'vote-timer']) {
      const el = $(id);
      if (!el) continue;
      const cur = Number(el.textContent);
      if (cur > 0) {
        // 仅在对应弹窗/界面可见时倒数
        if (id === 'intro-timer' && !$('overlay-intro').classList.contains('hidden')) {
          el.textContent = Math.max(0, cur - 1);
        } else if (id === 'rr-timer' && !$('overlay-round-result').classList.contains('hidden')) {
          el.textContent = Math.max(0, cur - 1);
        } else if (id === 'vote-timer' && appState.screen === 'vote') {
          el.textContent = Math.max(0, cur - 1);
        }
      }
    }
  }, 1000);

  // ======================== 13. 初始化启动 ========================
  function boot() {
    updateMuteButtons();
    const savedNick = localStorage.getItem('st_nickname');
    if (savedNick) {
      $('nickname-input').value = savedNick;
    }

    const params = new URLSearchParams(window.location.search);
    const urlRoom = params.get('room');
    if (urlRoom) {
      $('room-code-input').value = urlRoom.trim().toUpperCase().slice(0, 6);
    }

    requestAnimationFrame(renderFrame);
  }

  boot();
})();
