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
    DISGUISE: { icon: '🎭', name: '伪装卡', hint: '下次扫描阵营反色(按E)' },
    FREEZE: { icon: '❄️', name: '冰冻雷', hint: '冻住周围玩家2.2s(按E)' },
    TURBO: { icon: '⚡', name: '疾风靴', hint: '4.5s加速+45%且免击退(按E)' }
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
        case 'freeze': // 寒冰爆裂脆响
          this.playTone(1560, 680, 0.16, 'triangle', 0.17, 0);
          this.playTone(2093, 1046, 0.22, 'sine', 0.13, 0.04);
          this.playNoiseBurst(0.14, 2400, 0.16);
          break;
        case 'turbo': // 疾风加速破风音
          this.playTone(320, 1280, 0.22, 'sawtooth', 0.11, 0);
          this.playTone(640, 1680, 0.18, 'triangle', 0.12, 0.06);
          break;
        case 'portal': // 时空传送门扭曲跃迁
          this.playTone(280, 1120, 0.15, 'sine', 0.16, 0);
          this.playTone(1120, 420, 0.16, 'triangle', 0.14, 0.1);
          break;
        case 'jump': // 弹射蹦床弹性起跳
          this.playTone(240, 820, 0.18, 'sine', 0.18, 0);
          break;
        case 'airdrop': // 中场黄金宝箱空投号角
          this.playTone(587.33, 587.33, 0.13, 'triangle', 0.16, 0);
          this.playTone(783.99, 783.99, 0.14, 'triangle', 0.16, 0.11);
          this.playTone(1174.66, 1174.66, 0.3, 'sine', 0.18, 0.22);
          break;
        case 'shoot': // 脉冲枪清脆激光
          this.playTone(860, 290, 0.08, 'triangle', 0.11, 0);
          break;
        default:
          break;
      }
    }
  }

  const sfx = new SoundEngine();

  // ======================== 1.5 预加载定制 3D 卡通材质贴图 ========================
  const texAssets = {
    floorStone: null,
    wallBlock: null,
    bridgeWood: null,
    pitAbyss: null
  };

  function preloadGameTextures() {
    const entries = [
      ['floorStone', 'assets/toy-floor.jpg'],
      ['wallBlock', 'assets/toy-wall.jpg'],
      ['bridgeWood', 'assets/bridge-wood.jpg'],
      ['pitAbyss', 'assets/pit-abyss.jpg']
    ];
    for (const [key, src] of entries) {
      const img = new Image();
      img.onload = () => {
        texAssets[key] = img;
        // 贴图到位后立刻刷新离屏静态底图缓存
        appState.staticMapKey = '';
      };
      img.src = src;
    }
  }

  // 24 颗柔和环境飘浮微粒（每关呈现不同氛围色调）
  const ambientMotes = Array.from({ length: 24 }, (_, i) => ({
    x: ((i * 73) % LOGIC_W),
    y: ((i * 47) % LOGIC_H),
    r: 1.2 + (i % 3) * 0.7,
    vx: ((i % 2 === 0 ? 1 : -1) * (5 + (i % 5) * 2)),
    vy: -(6 + (i % 4) * 3),
    phase: i * 0.9
  }));

  // ======================== 2. 客户端全局状态 ========================
  // 优先直连 WebSocket，避免跨国弱网下被 HTTP Long-Polling 拖慢卡顿
  const socket = io({
    autoConnect: true,
    transports: ['websocket', 'polling'],
    upgrade: true
  });

  const BASE_SPEED = 180;
  const CROWN_SPEED_MULT = 0.8;
  const TURBO_SPEED_MULT = 1.45;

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
    ringWaves: [],   // { x, y, maxR, color, lineWidth, age, maxAge }
    floatTexts: [],  // { x, y, text, color, age, maxAge }
    particles: [],   // { x, y, vx, vy, color, size, age, maxAge }
    shakeTime: 0,
    shakeMag: 0,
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
    const isTouchDevice =
      window.matchMedia('(pointer: coarse)').matches ||
      /Mobi|Android|iPhone|iPad|iPod|MicroMessenger/i.test(navigator.userAgent);
    // 仅真实触屏手机或极窄竖屏(<=480px)自动触发90°横屏，避免电脑端半屏分屏误旋转
    const isPortraitPhone = (isTouchDevice || vw <= 480) && vw <= 900 && vh > vw;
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
    document.body.classList.toggle('bg-dim', name === 'lobby' || name === 'vote' || name === 'final');
    document.body.classList.toggle('bg-game', name === 'game');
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
    $('btn-mute-lobby').textContent = muted ? '音效: 关' : '音效: 开';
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
        availW = stageW - 472;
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
        if (p.isHost) tags.push('房主');
        if (p.id === appState.playerId) tags.push('本机');
        if (p.isAI) tags.push('AI 队友');
        if (!p.connected) tags.push('重连中...');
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

    // 局数赛制切换按钮（5关完整派对 / 3关快速局）
    const curRounds = Number(data.matchRounds) === 3 ? 3 : 5;
    if ($('btn-rounds-5') && $('btn-rounds-3')) {
      $('btn-rounds-5').classList.toggle('active', curRounds === 5);
      $('btn-rounds-3').classList.toggle('active', curRounds === 3);
      $('btn-rounds-5').disabled = !isHost;
      $('btn-rounds-3').disabled = !isHost;
    }

    // 单人调试 AI 开关
    const chk = $('chk-solo-bots');
    chk.checked = Boolean(data.soloDebugMode);
    chk.disabled = !isHost;

    // 开始按钮
    const startBtn = $('btn-start-game');
    if (isHost) {
      startBtn.disabled = !data.canStart;
      startBtn.innerHTML = data.canStart
        ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg><span>准备发车 · 开始游戏</span>'
        : '<span>等待满足开局条件</span>';
    } else {
      startBtn.disabled = true;
      startBtn.textContent = '等待房主开始游戏...';
    }
  }

  // ======================== 7. 游戏阶段浮层与 HUD 更新 ========================
  function applyPrivateIdentityHUD(myTeam, patternText, sideQuest) {
    if (myTeam) {
      const badge = $('hud-team-badge');
      badge.style.borderColor = myTeam.color;
      badge.style.background = `${myTeam.color}26`;
      const dot = badge.querySelector('.dot');
      dot.style.background = myTeam.color;
      dot.style.color = myTeam.color;
      $('hud-team-name').textContent = myTeam.name;
      $('hud-team-name').style.color = myTeam.color;
    }
    if (patternText) {
      $('hud-pattern-text').textContent = `格局: ${patternText}`;
    }
    if (sideQuest) {
      $('hud-quest-desc').textContent = sideQuest.desc;
      const qBox = $('hud-quest-box');
      if (qBox) qBox.classList.toggle('done', Boolean(sideQuest.completed));
      if (sideQuest.completed) {
        $('hud-quest-status').textContent = 'DONE ✓';
        $('hud-quest-status').style.color = '#15803d';
      } else {
        $('hud-quest-status').textContent = `${sideQuest.progress || 0}/${sideQuest.target}`;
        $('hud-quest-status').style.color = '#92400e';
      }
    }
  }

  function showRoundIntroOverlay(payload) {
    appState.levelMeta = payload.levelMeta;
    appState.snapshot = null;
    appState.renderPlayers.clear();
    appState.pushWaves = [];
    appState.ringWaves = [];
    appState.floatTexts = [];
    appState.particles = [];
    appState.shakeTime = 0;

    showScreen('game');
    $('overlay-round-result').classList.add('hidden');
    $('overlay-intro').classList.remove('hidden');
    $('spectate-bar').classList.add('hidden');
    $('event-banner').classList.add('hidden');

    const lv = payload.levelMeta;
    const totalR = lv.totalRounds || 5;
    $('intro-level-tag').textContent = `STAGE ${lv.number} / ${totalR}`;
    $('intro-level-name').textContent = `《${lv.name}》`;
    $('intro-level-sub').textContent = lv.subtitle;

    const wrap = $('canvas-wrap');
    if (wrap) wrap.className = `canvas-wrap theme-${lv.theme || 'ice'}`;

    const pill = $('intro-team-pill');
    pill.textContent = payload.myTeam.name;
    pill.style.borderColor = payload.myTeam.color;
    pill.style.color = '#ffffff';
    pill.style.background = payload.myTeam.color;

    $('intro-pattern-line').innerHTML = `本局格局：<strong>${payload.patternText}</strong>（己方人数未知）`;

    if (payload.mySideQuest) {
      $('intro-quest-title').textContent = payload.mySideQuest.title;
      $('intro-quest-desc').textContent = payload.mySideQuest.desc;
    }

    $('intro-timer').textContent = Math.ceil(payload.stateTimer || 5);
    if ($('hud-stage-badge')) $('hud-stage-badge').textContent = `${lv.number}/${totalR}`;
    $('hud-level-title').textContent = lv.name;
    $('hud-my-score').textContent = `${payload.myScore} 分`;
    applyPrivateIdentityHUD(payload.myTeam, payload.patternText, payload.mySideQuest);
  }

  function showRoundResultOverlay(payload) {
    showScreen('game');
    $('overlay-intro').classList.add('hidden');
    $('overlay-round-result').classList.remove('hidden');

    const sum = payload.roundSummary;
    const banner = $('rr-status-banner');
    if (sum.wipedOut) {
      banner.className = 'rr-stamp wipe';
      banner.textContent = 'WIPEOUT · 协作失败团灭';
      $('rr-status-desc').textContent = `仅 ${sum.escapedCount}/${sum.totalPlayers} 人进门（要求至少 ${sum.requiredEscapes} 人），全员本关得分清零`;
      sfx.play('fall');
    } else {
      banner.className = 'rr-stamp ok';
      banner.textContent = `STAGE ${sum.levelNumber} CLEAR · 协作达标`;
      $('rr-status-desc').textContent = `成功进门 ${sum.escapedCount}/${sum.totalPlayers} 人（达标线 ${sum.requiredEscapes} 人），本关得分已入账`;
      sfx.play('doorUnlock');
    }

    const list = $('rr-players-list');
    list.innerHTML = '';
    for (const p of sum.players) {
      const row = document.createElement('div');
      row.className = 'rr-row';
      const deltaStr = p.finalRoundDelta >= 0 ? `+${p.finalRoundDelta}` : `${p.finalRoundDelta}`;
      const statusTag = p.escaped ? '已过关' : '未进门';
      row.innerHTML = `
        <div class="rr-row-left">
          <span class="rr-dot" style="background:${p.avatarColor}"></span>
          <strong class="p-name"></strong>
          <small style="color:${p.escaped ? '#4ade80' : '#f87171'};font-weight:800">${statusTag}</small>
        </div>
        <div>
          <span style="color:${sum.wipedOut ? '#ff5c77' : '#2ee59d'};margin-right:10px;font-weight:900">本关 ${deltaStr}</span>
          <strong>总分 ${p.totalScore}</strong>
        </div>
      `;
      row.querySelector('.p-name').textContent = p.name + (p.id === appState.playerId ? ' (你)' : '');
      list.appendChild(row);
    }

    const q = payload.mySideQuest;
    if (q) {
      $('rr-my-quest-summary').textContent = q.completed
        ? `本关秘密副任务【${q.title}】：已达成 (+${q.reward}分${sum.wipedOut ? '，因团灭一并清零' : ''})`
        : `本关秘密副任务【${q.title}】：未达成`;
    }
    $('rr-timer').textContent = Math.ceil(payload.stateTimer || 6);
  }

  function updateHUDFromSnapshot(snap) {
    const totalR = snap.totalRounds || 5;
    if ($('hud-stage-badge')) $('hud-stage-badge').textContent = `${snap.levelNumber}/${totalR}`;
    $('hud-level-title').textContent = snap.levelName;

    const wrap = $('canvas-wrap');
    if (wrap && snap.levelTheme) {
      const targetCls = `canvas-wrap theme-${snap.levelTheme}`;
      if (wrap.className !== targetCls) wrap.className = targetCls;
    }

    const doorEl = $('hud-door-status');
    const doorBar = $('hud-door-bar');
    const doorText = $('hud-door-text');
    if (snap.doorUnlocked) {
      doorEl.className = 'hud-pill unlocked';
      if (doorBar) doorBar.style.width = '100%';
      if (doorText) doorText.textContent = '大门已开启';
    } else if (snap.unlockMode === 'CORES') {
      const pct = Math.round((snap.doorProgress || 0) * 100);
      doorEl.className = 'hud-pill locked';
      if (doorBar) doorBar.style.width = `${pct}%`;
      if (doorText) doorText.textContent = `搬运能源核 ${snap.coresDelivered || 0}/${snap.coresRequired || 2}`;
    } else {
      const pct = Math.round((snap.doorProgress || 0) * 100);
      doorEl.className = 'hud-pill locked';
      if (doorBar) doorBar.style.width = `${pct}%`;
      if (doorText) doorText.textContent = pct > 0 ? `解锁中 ${pct}%` : '大门未开 (踩A+B)';
    }

    const timerEl = $('hud-timer');
    timerEl.textContent = `${snap.timeLeft.toFixed(1)}s`;
    timerEl.classList.toggle('urgent', snap.timeLeft <= 12);

    $('hud-escape-progress').textContent = `进门 ${snap.escapedCount}/${snap.totalPlayers} · 需≥${snap.requiredEscapes}人`;

    const airEl = $('hud-airdrop-pill');
    if (airEl) {
      if (snap.airdropSpawned) {
        airEl.textContent = '宝箱已空降!';
        airEl.classList.add('active');
      } else {
        const left = Math.ceil(snap.airdropCountdown || 0);
        airEl.textContent = `空投 ${left}s`;
        airEl.classList.remove('active');
      }
    }

    $('hud-my-score').textContent = `${snap.self.score} 分`;

    applyPrivateIdentityHUD(snap.self.myTeam, snap.self.patternText, snap.self.sideQuest);

    // 更新道具栏、触屏道具键与桌面右下角技能盘
    const itemBox = $('hud-item-box');
    const touchItemBtn = $('btn-touch-item');
    const pcItemBtn = $('pc-btn-item');
    if (snap.self.heldItem && ITEM_META[snap.self.heldItem]) {
      const key = snap.self.heldItem;
      const m = ITEM_META[key];
      itemBox.className = `item-box item-${key}`;
      $('hud-item-icon').textContent = m.icon;
      $('hud-item-name').textContent = m.name;
      $('hud-item-hint').textContent = m.hint;

      touchItemBtn.classList.remove('disabled');
      $('touch-item-label').textContent = m.name;
      $('touch-item-sub').textContent = '点击释放';

      if (pcItemBtn) {
        pcItemBtn.className = `pc-skill-btn pc-item-pad item-${key}`;
        $('pc-item-icon').textContent = m.icon;
        $('pc-item-name').textContent = m.name;
      }
    } else if (snap.self.disguiseActive) {
      itemBox.className = 'item-box item-DISGUISE';
      $('hud-item-icon').textContent = '🎭';
      $('hud-item-name').textContent = '伪装生效中';
      $('hud-item-hint').textContent = '下次参与扫描圈将反色计入';

      touchItemBtn.classList.add('disabled');
      $('touch-item-label').textContent = '已伪装';
      $('touch-item-sub').textContent = '待扫描';

      if (pcItemBtn) {
        pcItemBtn.className = 'pc-skill-btn pc-item-pad item-DISGUISE';
        $('pc-item-icon').textContent = '🎭';
        $('pc-item-name').textContent = '伪装中';
      }
    } else {
      itemBox.className = 'item-box empty';
      $('hud-item-icon').textContent = '🎒';
      $('hud-item-name').textContent = '无道具';
      $('hud-item-hint').textContent = '拾取 烟雾/伪装/冰冻/疾风';

      touchItemBtn.classList.add('disabled');
      $('touch-item-label').textContent = '道具';
      $('touch-item-sub').textContent = '空';

      if (pcItemBtn) {
        pcItemBtn.className = 'pc-skill-btn pc-item-pad empty';
        $('pc-item-icon').textContent = '🎒';
        $('pc-item-name').textContent = '道具空';
      }
    }

    // 更新触屏与桌面端推搡按钮扇形冷却遮罩
    const cd = snap.self.pushCooldown || 0;
    const maxCd = snap.self.pushCooldownMax || 4.0;
    const mask = $('push-cd-mask');
    const pcMask = $('pc-push-cd-mask');
    if (cd > 0.02) {
      const deg = Math.min(360, Math.round((cd / maxCd) * 360));
      const grad = `conic-gradient(rgba(15, 23, 42, 0.82) ${deg}deg, transparent ${deg}deg)`;
      mask.style.background = grad;
      $('touch-push-cd').textContent = `${cd.toFixed(1)}s`;
      if (pcMask) pcMask.style.background = grad;
      if ($('pc-push-cd')) $('pc-push-cd').textContent = `${cd.toFixed(1)}s`;
    } else {
      mask.style.background = 'none';
      $('touch-push-cd').textContent = '就绪';
      if (pcMask) pcMask.style.background = 'none';
      if ($('pc-push-cd')) $('pc-push-cd').textContent = '就绪';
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
      card.className = 'polaroid-card' + (selected ? ' selected' : '');
      card.innerHTML = `
        <span class="polaroid-stamp">是队友</span>
        <div class="polaroid-photo">
          <div class="seat-avatar" style="background:${c.avatarColor}"></div>
        </div>
        <div class="polaroid-name"></div>
        <div class="polaroid-score">累计 ${c.score} 分</div>
      `;
      card.querySelector('.polaroid-name').textContent = c.name;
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
      subBtn.textContent = '已锁定 · 等待其他人...';
    } else {
      const hasChoice = appState.voteLoneWolf || appState.voteSelected.size > 0;
      subBtn.disabled = !hasChoice;
      subBtn.textContent = hasChoice ? '确认锁定认亲名单' : '请勾选队友 或 选“我是独狼”';
    }
  }

  const AWARD_SVGS = {
    BEST_MOLE: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 17.5L3 6V3h3l11.5 11.5"/><path d="M13 19l6-6"/></svg>',
    OSCAR_ACTOR: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9 10h.01M15 10h.01M9.5 15a3.5 3.5 0 0 0 5 0"/></svg>',
    TRAP_MASTER: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15 10 22 10 16 14 18 22 12 17 6 22 8 14 2 10 9 10"/></svg>',
    COIN_KING: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v10M9 10h6M9 14h6"/></svg>'
  };

  function renderFinalResult(data) {
    showScreen('final');
    appState.hostId = data.hostId;
    const isHost = data.hostId === appState.playerId;
    const sum = data.summary;

    const winners = sum.teamRankings.filter(t => t.isWinner);
    const winNames = winners.map(w => w.name).join(' & ');
    $('final-winner-banner').textContent = `${winNames} 夺得最终冠军！`;
    sfx.play('doorUnlock');

    // 1. 阵营领奖台对比卡片
    const teamsRow = $('final-teams-row');
    teamsRow.innerHTML = '';
    for (const t of sum.teamRankings) {
      const card = document.createElement('div');
      card.className = 'team-result-card' + (t.isWinner ? ' winner' : '');
      const subColor = t.isWinner ? '#57534e' : '#94a3b8';
      const titleColor = t.isWinner ? '#0f1326' : t.color;
      card.innerHTML = `
        <div>
          ${t.isWinner ? '<span class="team-winner-crown">CHAMPION · 冠军</span><br/>' : ''}
          <strong style="color:${titleColor};font-size:18px;font-weight:900">${t.name}</strong>
          <div style="font-size:12px;color:${subColor};font-weight:700;margin-top:4px">
            ${t.memberCount} 人 · 总分 ${t.totalScore} 分
          </div>
        </div>
        <div style="text-align:right">
          <div style="font-size:11px;font-weight:800;color:${subColor}">阵营人均分</div>
          <div class="team-avg-num" style="color:${t.color}">${t.avgScore}</div>
        </div>
      `;
      teamsRow.appendChild(card);
    }

    // 2. 四张彩色漫画贴纸荣誉勋章
    const awardsGrid = $('final-awards-grid');
    awardsGrid.innerHTML = '';
    sum.awards.forEach((aw, idx) => {
      const card = document.createElement('div');
      card.className = `award-card st-${idx % 4}`;
      const ico = AWARD_SVGS[aw.id] || '';
      card.innerHTML = `
        <div class="award-head">
          <span class="award-title">${aw.title}</span>
          <span class="award-badge-ico">${ico}</span>
        </div>
        <div class="award-winner">
          <span class="rr-dot" style="background:${aw.avatarColor}"></span>
          <span class="aw-name"></span>
        </div>
        <span class="award-detail">${aw.detail}</span>
      `;
      card.querySelector('.aw-name').textContent = aw.playerName;
      awardsGrid.appendChild(card);
    });

    // 3. 全员真实阵营与得分明细
    const table = $('final-players-table');
    table.innerHTML = '';
    const nameById = new Map(sum.players.map(p => [p.id, p.name]));

    for (const p of sum.players) {
      let voteDesc = '未提交投票';
      if (p.vote.submitted) {
        if (p.vote.isLoneWolf) {
          voteDesc = '自认独狼';
        } else if (p.vote.selectedIds.length > 0) {
          voteDesc = '指认队友：' + p.vote.selectedIds.map(id => nameById.get(id) || id).join('、');
        }
      }
      const row = document.createElement('div');
      row.className = 'final-p-row';
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:9px;min-width:0">
          <span class="rr-dot" style="background:${p.avatarColor};flex-shrink:0"></span>
          <div style="min-width:0">
            <div>
              <strong class="fp-name"></strong>
              <span class="final-team-tag" style="color:${p.teamColor};margin-left:6px">${p.teamName}</span>
            </div>
            <div class="fp-vote" style="font-size:11.5px;color:#94a3b8;font-weight:700;margin-top:2px"></div>
          </div>
        </div>
        <div style="text-align:right;white-space:nowrap">
          <div style="font-size:11px;color:#cbd5e1;font-weight:700">
            闯关 ${p.gameScore}${p.voteCorrect ? '<span class="bonus-chip">+40 认亲</span>' : ''}
          </div>
          <strong style="font-size:16px;color:#ffd43b">${p.finalScore} 分</strong>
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
    $('btn-play-again').innerHTML = isHost
      ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg><span>再来一局（重新洗牌阵营）</span>'
      : '<span>等待房主开启下一局...</span>';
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

  function triggerShake(mag = 5, dur = 0.16) {
    appState.shakeMag = Math.max(appState.shakeMag, mag);
    appState.shakeTime = Math.max(appState.shakeTime, dur);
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
          triggerShake(4, 0.12);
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
        triggerShake(7, 0.2);
        spawnBurstParticles(e.x, e.y, '#ef4444', 16);
      } else if (e.type === 'playerEscape') {
        spawnBurstParticles(e.x, e.y, '#4ade80', 16);
      } else if (e.type === 'scanComplete') {
        triggerShake(5, 0.16);
        spawnBurstParticles(e.x, e.y, e.allSame ? '#34d399' : '#f87171', 22);
      } else if (e.type === 'crownSpawn' || e.type === 'crownPickup') {
        spawnBurstParticles(e.x, e.y, '#facc15', 16);
      } else if (e.type === 'doorUnlock') {
        triggerShake(6, 0.22);
        appState.ringWaves.push({ x: 400, y: 60, maxR: 130, color: '#4ade80', lineWidth: 4, age: 0, maxAge: 0.48 });
      } else if (e.type === 'freezeBlast') {
        triggerShake(6, 0.18);
        appState.ringWaves.push({ x: e.x, y: e.y, maxR: e.radius || 115, color: '#67e8f9', lineWidth: 5, age: 0, maxAge: 0.42 });
        spawnBurstParticles(e.x, e.y, '#67e8f9', 20);
      } else if (e.type === 'turboStart') {
        appState.ringWaves.push({ x: e.x, y: e.y, maxR: 52, color: '#fde047', lineWidth: 3.5, age: 0, maxAge: 0.3 });
        spawnBurstParticles(e.x, e.y, '#fde047', 12);
      } else if (e.type === 'portalWarp') {
        if (typeof e.fromX === 'number') {
          appState.ringWaves.push({ x: e.fromX, y: e.fromY, maxR: 46, color: '#e879f9', lineWidth: 3.5, age: 0, maxAge: 0.34 });
          spawnBurstParticles(e.fromX, e.fromY, '#e879f9', 10);
        }
        appState.ringWaves.push({ x: e.x, y: e.y, maxR: 52, color: '#22d3ee', lineWidth: 4, age: 0, maxAge: 0.38 });
        spawnBurstParticles(e.x, e.y, '#22d3ee', 12);
      } else if (e.type === 'jumpLaunch') {
        appState.ringWaves.push({ x: e.x, y: e.y, maxR: 44, color: '#facc15', lineWidth: 3.5, age: 0, maxAge: 0.28 });
        spawnBurstParticles(e.x, e.y, '#fbbf24', 10);
      } else if (e.type === 'airdrop') {
        triggerShake(6, 0.2);
        if (Array.isArray(e.spots)) {
          for (const sp of e.spots) {
            appState.ringWaves.push({ x: sp.x, y: sp.y, maxR: 58, color: '#facc15', lineWidth: 4, age: 0, maxAge: 0.55 });
            spawnBurstParticles(sp.x, sp.y, '#fde047', 14);
          }
        }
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
   * 预渲染 3D 卡通材质 + 2.5D 立体静态地形层到离屏 Canvas
   * - 第 1 关《破冰广场》：手绘 3D 石砖 + 2.5D 立体铆钉堡垒墙
   * - 第 2 关《罗生门独木桥》：暖棕木板独木桥 + 紫黑星空旋涡深渊
   * - 第 3 关《王冠大逃杀》：皇家暗金石砖斗兽场 + 中央王冠金光聚光灯晕
   */
  function ensureStaticMapCache(meta) {
    const texSig = [
      texAssets.floorStone ? '1' : '0',
      texAssets.wallBlock ? '1' : '0',
      texAssets.bridgeWood ? '1' : '0',
      texAssets.pitAbyss ? '1' : '0'
    ].join('');
    const theme = meta.theme || 'workshop';
    const key = `v5_bright_${meta.index}_${meta.number}_${theme}_${texSig}`;
    if (appState.staticMapCanvas && appState.staticMapKey === key) {
      return appState.staticMapCanvas;
    }
    const off = document.createElement('canvas');
    off.width = LOGIC_W;
    off.height = LOGIC_H;
    const octx = off.getContext('2d');
    const grid = meta.grid;
    const isBridgeLevel = theme === 'sawbridge' || theme === 'bridge';
    const isPortalLevel = theme === 'laserpark' || theme === 'portal';
    const isLavaLevel = theme === 'mechfoundry' || theme === 'lava';
    const isRoyalLevel = theme === 'royalarena' || theme === 'royal';

    // 第一遍：铺设亮色 3D 潮玩积木地板 / 暖木桥 / 熔岩裂谷
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const ch = grid[r][c];
        const x = c * TILE;
        const y = r * TILE;

        if (ch === 'P') {
          if (isLavaLevel) {
            const lg = octx.createRadialGradient(x + 20, y + 20, 4, x + 20, y + 20, 26);
            lg.addColorStop(0, '#fde047');
            lg.addColorStop(0.38, '#f97316');
            lg.addColorStop(0.82, '#dc2626');
            lg.addColorStop(1, '#7f1d1d');
            octx.fillStyle = lg;
            octx.fillRect(x, y, TILE, TILE);
          } else {
            if (texAssets.pitAbyss) {
              octx.drawImage(texAssets.pitAbyss, ((c * 64) % 192), ((r * 64) % 192), 64, 64, x, y, TILE, TILE);
            } else {
              octx.fillStyle = '#1e1b4b';
              octx.fillRect(x, y, TILE, TILE);
            }
          }
          const isFloor = (nr, nc) => nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS && grid[nr][nc] !== 'P' && grid[nr][nc] !== '#';
          octx.fillStyle = isLavaLevel ? '#fbbf24' : '#facc15';
          if (isFloor(r - 1, c)) octx.fillRect(x, y, TILE, 3.5);
          if (isFloor(r + 1, c)) octx.fillRect(x, y + TILE - 3.5, TILE, 3.5);
          if (isFloor(r, c - 1)) octx.fillRect(x, y, 3.5, TILE);
          if (isFloor(r, c + 1)) octx.fillRect(x + TILE - 3.5, y, 3.5, TILE);
          continue;
        }

        const useWood = isBridgeLevel && r >= 4 && r <= 9 && ch !== '#';
        if (useWood && texAssets.bridgeWood) {
          octx.drawImage(texAssets.bridgeWood, (c % 2) * 80, (r % 2) * 80, 80, 80, x, y, TILE, TILE);
        } else if (texAssets.floorStone) {
          octx.drawImage(texAssets.floorStone, (c % 4) * 40, (r % 4) * 40, 40, 40, x, y, TILE, TILE);
          if (isPortalLevel) {
            octx.fillStyle = 'rgba(139, 92, 246, 0.14)';
            octx.fillRect(x, y, TILE, TILE);
          } else if (isLavaLevel) {
            octx.fillStyle = 'rgba(251, 146, 60, 0.18)';
            octx.fillRect(x, y, TILE, TILE);
          } else if (isRoyalLevel) {
            octx.fillStyle = 'rgba(250, 204, 21, 0.15)';
            octx.fillRect(x, y, TILE, TILE);
          }
        } else {
          octx.fillStyle = (r + c) % 2 === 0 ? '#f1f5f9' : '#dbeafe';
          octx.fillRect(x, y, TILE, TILE);
        }

        if (ch === 'S') {
          octx.fillStyle = 'rgba(56, 189, 248, 0.25)';
          octx.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);
          octx.strokeStyle = '#0284c7';
          octx.strokeRect(x + 2, y + 2, TILE - 4, TILE - 4);
        } else if (ch === 'Z') {
          octx.fillStyle = 'rgba(14, 165, 233, 0.18)';
          octx.fillRect(x, y, TILE, TILE);
        }
      }
    }

    // 轨道电锯凹槽底线
    for (const tr of (meta.sawTracks || [])) {
      octx.save();
      octx.strokeStyle = '#334155';
      octx.lineWidth = 10;
      octx.lineCap = 'round';
      octx.beginPath();
      octx.moveTo(tr.x1, tr.y1);
      octx.lineTo(tr.x2, tr.y2);
      octx.stroke();
      octx.strokeStyle = '#facc15';
      octx.lineWidth = 3;
      octx.setLineDash([8, 8]);
      octx.beginPath();
      octx.moveTo(tr.x1, tr.y1);
      octx.lineTo(tr.x2, tr.y2);
      octx.stroke();
      octx.restore();
    }

    // 王冠关中央舞台金色聚光灯底晕
    if (isRoyalLevel) {
      const rg = octx.createRadialGradient(380, 260, 12, 380, 260, 160);
      rg.addColorStop(0, 'rgba(250, 204, 21, 0.24)');
      rg.addColorStop(0.6, 'rgba(234, 88, 12, 0.09)');
      rg.addColorStop(1, 'rgba(0, 0, 0, 0)');
      octx.fillStyle = rg;
      octx.fillRect(0, 0, LOGIC_W, LOGIC_H);
    }

    // 第二遍：为每一块 2.5D 堡垒墙壁投下柔和真实的地面长投影
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (grid[r][c] !== '#') continue;
        const x = c * TILE;
        const y = r * TILE;
        if (r + 1 < ROWS && grid[r + 1][c] !== '#') {
          const sh = octx.createLinearGradient(0, y + TILE, 0, y + TILE + 15);
          sh.addColorStop(0, 'rgba(2, 5, 16, 0.72)');
          sh.addColorStop(1, 'rgba(2, 5, 16, 0)');
          octx.fillStyle = sh;
          octx.fillRect(x, y + TILE, TILE, 15);
        }
        if (c + 1 < COLS && grid[r][c + 1] !== '#') {
          const shR = octx.createLinearGradient(x + TILE, 0, x + TILE + 10, 0);
          shR.addColorStop(0, 'rgba(2, 5, 16, 0.42)');
          shR.addColorStop(1, 'rgba(2, 5, 16, 0)');
          octx.fillStyle = shR;
          octx.fillRect(x + TILE, y, 10, TILE);
        }
      }
    }

    // 第三遍：绘制定制 3D 卡通立体铆钉堡垒墙块
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (grid[r][c] !== '#') continue;
        const x = c * TILE;
        const y = r * TILE;

        if (texAssets.wallBlock) {
          octx.drawImage(texAssets.wallBlock, x, y, TILE, TILE);
          if (isRoyalLevel) {
            octx.fillStyle = 'rgba(180, 83, 9, 0.18)';
            octx.fillRect(x, y, TILE, TILE);
          } else if (isLavaLevel) {
            octx.fillStyle = 'rgba(154, 52, 18, 0.24)';
            octx.fillRect(x, y, TILE, TILE);
          } else if (isPortalLevel) {
            octx.fillStyle = 'rgba(109, 40, 217, 0.2)';
            octx.fillRect(x, y, TILE, TILE);
          }
        } else {
          octx.fillStyle = '#253356';
          octx.fillRect(x, y, TILE, TILE);
          octx.fillStyle = '#475c8a';
          octx.fillRect(x + 2, y + 2, TILE - 4, TILE - 9);
        }
        octx.strokeStyle = 'rgba(6, 9, 22, 0.55)';
        octx.lineWidth = 1;
        octx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
      }
    }

    // 轻微舞台四周暗角，突出竞技场层次感
    const vig = octx.createRadialGradient(LOGIC_W / 2, LOGIC_H / 2, LOGIC_H * 0.36, LOGIC_W / 2, LOGIC_H / 2, LOGIC_W * 0.66);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(4, 6, 16, 0.34)');
    octx.fillStyle = vig;
    octx.fillRect(0, 0, LOGIC_W, LOGIC_H);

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

    // 轻微镜头震动（推搡/冰冻/落坑/开门/空投打击感）
    let shakeX = 0;
    let shakeY = 0;
    if (appState.shakeTime > 0) {
      appState.shakeTime = Math.max(0, appState.shakeTime - dt);
      const decay = appState.shakeTime > 0 ? Math.min(1, appState.shakeTime * 6) : 0;
      shakeX = (Math.random() - 0.5) * 2 * appState.shakeMag * decay;
      shakeY = (Math.random() - 0.5) * 2 * appState.shakeMag * decay;
      if (appState.shakeTime <= 0) appState.shakeMag = 0;
    }

    ctx.save();
    if (shakeX || shakeY) ctx.translate(shakeX, shakeY);

    // 1. 直接贴上离屏缓存的静态底图（地板、墙、深渊、出生区、扫描底色）
    const staticBg = ensureStaticMapCache(meta);
    ctx.drawImage(staticBg, 0, 0);

    // 仅重绘动态变化机关格（定时尖刺 T、双人踏板 A/B、终点大门 G、传送门 O、弹射蹦床 J）
    const spikePhase = snap ? snap.spikePhase : 'SAFE';
    const doorUnlocked = snap ? snap.doorUnlocked : false;
    const plateAActive = snap ? snap.plateAActive : false;
    const plateBActive = snap ? snap.plateBActive : false;

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const ch = grid[r][c];
        if (ch !== 'T' && ch !== 'A' && ch !== 'B' && ch !== 'G' && ch !== 'O' && ch !== 'J') continue;
        const x = c * TILE;
        const y = r * TILE;

        if (ch === 'T') {
          // 定时尖刺：圆角金属凹槽 + 3D 金属尖刺锥体
          ctx.save();
          ctx.fillStyle = '#141c30';
          ctx.beginPath();
          ctx.roundRect ? ctx.roundRect(x + 3, y + 3, TILE - 6, TILE - 6, 5) : ctx.rect(x + 3, y + 3, TILE - 6, TILE - 6);
          ctx.fill();
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
          ctx.lineWidth = 1;
          ctx.stroke();

          if (spikePhase === 'SAFE') {
            for (const [ox, oy] of [[12, 12], [28, 12], [12, 28], [28, 28]]) {
              ctx.beginPath();
              ctx.arc(x + ox, y + oy, 3.6, 0, Math.PI * 2);
              ctx.fillStyle = '#070b15';
              ctx.fill();
              ctx.strokeStyle = '#334155';
              ctx.lineWidth = 1;
              ctx.stroke();
            }
          } else if (spikePhase === 'WARN') {
            const blink = 0.5 + 0.5 * Math.sin(timeSec * 26);
            ctx.fillStyle = `rgba(250, 204, 21, ${0.15 + blink * 0.35})`;
            ctx.fillRect(x + 4, y + 4, TILE - 8, TILE - 8);
            ctx.strokeStyle = '#facc15';
            ctx.lineWidth = 2;
            ctx.strokeRect(x + 4, y + 4, TILE - 8, TILE - 8);
            // 微微探头的金属刺尖
            ctx.fillStyle = '#fef08a';
            for (const [ox, oy] of [[12, 13], [28, 13], [12, 29], [28, 29]]) {
              ctx.beginPath();
              ctx.moveTo(x + ox, y + oy - 4);
              ctx.lineTo(x + ox - 3, y + oy + 2);
              ctx.lineTo(x + ox + 3, y + oy + 2);
              ctx.closePath();
              ctx.fill();
            }
          } else {
            // 激活态：猩红霓虹底光 + 3D 双面寒光尖刺
            ctx.fillStyle = 'rgba(239, 68, 68, 0.32)';
            ctx.fillRect(x + 3, y + 3, TILE - 6, TILE - 6);
            ctx.strokeStyle = '#f87171';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(x + 3.5, y + 3.5, TILE - 7, TILE - 7);
            for (const [ox, oy] of [[12, 13], [28, 13], [12, 29], [28, 29]]) {
              // 亮左面
              ctx.beginPath();
              ctx.moveTo(x + ox, y + oy - 8);
              ctx.lineTo(x + ox - 5.5, y + oy + 5);
              ctx.lineTo(x + ox, y + oy + 5);
              ctx.closePath();
              ctx.fillStyle = '#fecaca';
              ctx.fill();
              // 暗右面
              ctx.beginPath();
              ctx.moveTo(x + ox, y + oy - 8);
              ctx.lineTo(x + ox + 5.5, y + oy + 5);
              ctx.lineTo(x + ox, y + oy + 5);
              ctx.closePath();
              ctx.fillStyle = '#ef4444';
              ctx.fill();
            }
          }
          ctx.restore();
        } else if (ch === 'A' || ch === 'B') {
          // 双人联动能源踏板 A / B（带外圈发光脉冲）
          const active = ch === 'A' ? plateAActive : plateBActive;
          ctx.save();
          if (active) {
            const g = ctx.createRadialGradient(x + 20, y + 20, 6, x + 20, y + 20, 26);
            g.addColorStop(0, 'rgba(74, 222, 128, 0.55)');
            g.addColorStop(1, 'rgba(74, 222, 128, 0)');
            ctx.fillStyle = g;
            ctx.fillRect(x - 6, y - 6, TILE + 12, TILE + 12);
          }
          ctx.beginPath();
          ctx.roundRect ? ctx.roundRect(x + 4, y + 4, TILE - 8, TILE - 8, 8) : ctx.rect(x + 4, y + 4, TILE - 8, TILE - 8);
          ctx.fillStyle = active ? 'rgba(34, 197, 94, 0.36)' : 'rgba(14, 165, 233, 0.16)';
          ctx.fill();
          ctx.strokeStyle = active ? '#4ade80' : '#38bdf8';
          ctx.lineWidth = active ? 2.8 : 2;
          ctx.stroke();

          ctx.fillStyle = active ? '#dcfce7' : '#bae6fd';
          ctx.font = '900 17px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ch, x + TILE / 2, y + TILE / 2 + 1);
          ctx.restore();
        } else if (ch === 'G') {
          // 终点能量传送大门 G
          ctx.save();
          if (doorUnlocked) {
            const pulse = 0.28 + 0.14 * Math.sin(timeSec * 5 + c);
            const gGrad = ctx.createLinearGradient(x, y, x, y + TILE);
            gGrad.addColorStop(0, `rgba(16, 185, 129, ${pulse + 0.25})`);
            gGrad.addColorStop(1, `rgba(52, 211, 153, ${pulse})`);
            ctx.fillStyle = gGrad;
            ctx.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);
            ctx.strokeStyle = '#6ee7b7';
            ctx.lineWidth = 2;
            ctx.strokeRect(x + 2, y + 2, TILE - 4, TILE - 4);
            // 向上流动的传送光条
            const flowY = y + TILE - ((timeSec * 36 + c * 9) % TILE);
            ctx.fillStyle = 'rgba(209, 250, 229, 0.55)';
            ctx.fillRect(x + 6, flowY, TILE - 12, 2.5);
          } else {
            ctx.fillStyle = 'rgba(127, 29, 29, 0.32)';
            ctx.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);
            // 激光封锁光束
            const beamA = 0.65 + 0.3 * Math.sin(timeSec * 8);
            ctx.strokeStyle = `rgba(248, 113, 113, ${beamA})`;
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(x + 3, y + 12);
            ctx.lineTo(x + TILE - 3, y + 12);
            ctx.moveTo(x + 3, y + 28);
            ctx.lineTo(x + TILE - 3, y + 28);
            ctx.stroke();
          }
          ctx.restore();
        } else if (ch === 'O') {
          // 双向时空传送门 O（双环霓虹旋涡）
          const cx = x + TILE / 2;
          const cy = y + TILE / 2;
          ctx.save();
          const pg = ctx.createRadialGradient(cx, cy, 3, cx, cy, 22);
          pg.addColorStop(0, 'rgba(232, 121, 249, 0.92)');
          pg.addColorStop(0.55, 'rgba(34, 211, 238, 0.5)');
          pg.addColorStop(1, 'rgba(34, 211, 238, 0)');
          ctx.fillStyle = pg;
          ctx.beginPath();
          ctx.arc(cx, cy, 22, 0, Math.PI * 2);
          ctx.fill();

          ctx.translate(cx, cy);
          ctx.rotate(timeSec * 3.2);
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 2.6;
          ctx.setLineDash([7, 5]);
          ctx.beginPath();
          ctx.arc(0, 0, 15, 0, Math.PI * 2);
          ctx.stroke();

          ctx.rotate(-timeSec * 6.4);
          ctx.strokeStyle = '#f0abfc';
          ctx.lineWidth = 2.2;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.beginPath();
          ctx.arc(0, 0, 4.2 + Math.sin(timeSec * 8) * 1, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.restore();
        } else if (ch === 'J') {
          // 弹射蹦床 J（脉冲弹簧跳板）
          const cx = x + TILE / 2;
          const cy = y + TILE / 2;
          const pulse = 0.5 + 0.5 * Math.sin(timeSec * 7 + c);
          ctx.save();
          ctx.beginPath();
          ctx.roundRect ? ctx.roundRect(x + 4, y + 4, TILE - 8, TILE - 8, 9) : ctx.rect(x + 4, y + 4, TILE - 8, TILE - 8);
          ctx.fillStyle = `rgba(245, 158, 11, ${0.26 + pulse * 0.2})`;
          ctx.fill();
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 2.4;
          ctx.stroke();

          // 内弹簧高亮圈与弹跳双箭标
          ctx.beginPath();
          ctx.arc(cx, cy, 10 + pulse * 1.5, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(254, 240, 138, 0.85)';
          ctx.lineWidth = 1.8;
          ctx.stroke();

          ctx.fillStyle = '#fef9c3';
          ctx.font = '900 13px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('⚡', cx, cy + 0.5);
          ctx.restore();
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

    // 2. 绘制中央同心扫描圈科幻雷达阵特效 (Z 区域包围盒)
    if (meta.scanBounds) {
      const sb = meta.scanBounds;
      const cd = snap ? snap.scanCooldown : 0;
      const prog = snap ? snap.scanProgress : 0;
      const occ = snap ? snap.scanOccupancy : 0;
      const req = snap ? snap.scanRequired : meta.scanRequired;

      ctx.save();
      // 外框虚线跑马灯
      ctx.strokeStyle = cd > 0 ? 'rgba(148, 163, 184, 0.3)' : 'rgba(56, 189, 248, 0.8)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = -timeSec * 26;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(sb.x + 3, sb.y + 3, sb.w - 6, sb.h - 6, 10) : ctx.rect(sb.x + 3, sb.y + 3, sb.w - 6, sb.h - 6);
      ctx.stroke();
      ctx.setLineDash([]);

      // 同心双环 + 实时旋转科幻雷达扫描光束
      const maxR = Math.min(sb.w, sb.h) * 0.44;
      if (cd <= 0) {
        const sweepA = timeSec * 2.2;
        ctx.beginPath();
        ctx.moveTo(sb.cx, sb.cy);
        ctx.arc(sb.cx, sb.cy, maxR, sweepA, sweepA + 0.9);
        ctx.closePath();
        ctx.fillStyle = occ >= req ? 'rgba(56, 189, 248, 0.34)' : 'rgba(56, 189, 248, 0.16)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(sb.cx, sb.cy, maxR, 0, Math.PI * 2);
      ctx.strokeStyle = cd > 0 ? 'rgba(100, 116, 139, 0.35)' : 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(sb.cx, sb.cy, maxR * 0.58, 0, Math.PI * 2);
      ctx.strokeStyle = cd > 0 ? 'rgba(100, 116, 139, 0.2)' : 'rgba(56, 189, 248, 0.28)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // 扫描蓄力进度发光弧
      if (prog > 0 && cd <= 0) {
        ctx.beginPath();
        ctx.arc(sb.cx, sb.cy, maxR + 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      ctx.font = 'bold 11.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = 'rgba(7, 11, 24, 0.85)';
      ctx.lineWidth = 3;
      const scanLabel = cd > 0 ? `扫描冷却 ${cd.toFixed(1)}s` : `📡 扫描圈 (${occ}/${req}人)`;
      ctx.strokeText(scanLabel, sb.cx, sb.cy);
      ctx.fillStyle = cd > 0 ? '#94a3b8' : occ >= req ? '#7dd3fc' : '#e0f2fe';
      ctx.fillText(scanLabel, sb.cx, sb.cy);
      ctx.restore();
    }

    if (!snap) {
      ctx.restore();
      return;
    }

    // 3. 绘制地面高质感拾取物
    // 3.1 普通金币 C (+10) 与 中场空投黄金宝箱 (+25)
    for (const coin of snap.coins) {
      if (coin.collected) continue;
      if (coin.isChest) {
        // 黄金宝箱 (+25分)：耀眼金红宝匣 + 脉冲光环
        const bob = Math.sin(timeSec * 5 + coin.x * 0.05) * 2.5;
        ctx.save();
        ctx.translate(coin.x, coin.y + bob);
        const cg = ctx.createRadialGradient(0, 0, 3, 0, 0, 22);
        cg.addColorStop(0, 'rgba(254, 240, 138, 0.9)');
        cg.addColorStop(0.55, 'rgba(245, 158, 11, 0.42)');
        cg.addColorStop(1, 'rgba(245, 158, 11, 0)');
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(0, 0, 22, 0, Math.PI * 2);
        ctx.fill();

        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(-12, -9, 24, 18, 4) : ctx.rect(-12, -9, 24, 18);
        ctx.fillStyle = '#d97706';
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#fef08a';
        ctx.stroke();

        ctx.fillStyle = '#facc15';
        ctx.fillRect(-12, -2, 24, 4);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-3, -4, 6, 7);

        ctx.font = '900 9.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeStyle = '#0f1326';
        ctx.lineWidth = 2.6;
        ctx.strokeText('+25', 0, -13);
        ctx.fillStyle = '#fef08a';
        ctx.fillText('+25', 0, -13);
        ctx.restore();
        continue;
      }

      const bob = Math.sin(timeSec * 4.2 + coin.x * 0.1) * 2.2;
      const spinScale = 0.45 + 0.55 * Math.abs(Math.cos(timeSec * 3.6 + coin.x * 0.04));
      ctx.save();
      ctx.translate(coin.x, coin.y + bob);
      // 地面柔影
      ctx.beginPath();
      ctx.ellipse(0, 10 - bob * 0.4, 6.5, 2.5, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.fill();

      ctx.scale(spinScale, 1);
      const cg = ctx.createRadialGradient(-2, -3, 1, 0, 0, 9.5);
      cg.addColorStop(0, '#fef9c3');
      cg.addColorStop(0.55, '#facc15');
      cg.addColorStop(1, '#ca8a04');
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fillStyle = cg;
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#fef08a';
      ctx.stroke();

      if (spinScale > 0.62) {
        ctx.fillStyle = '#713f12';
        ctx.font = '900 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('$', 0, 0.5);
      }
      ctx.restore();
    }

    // 3.2 多面切割暗标水晶（仅 isMyTeamCrystal === true 绘制圣光金晶，否则低调神秘棱晶）
    for (const cr of snap.crystals) {
      if (cr.collected) continue;
      const bob = Math.sin(timeSec * 3.6 + cr.y * 0.08) * 2.6;
      ctx.save();
      ctx.translate(cr.x, cr.y + bob);

      if (cr.isMyTeamCrystal) {
        const glowR = 20 + Math.sin(timeSec * 6) * 3;
        const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, glowR);
        grad.addColorStop(0, 'rgba(254, 240, 138, 0.95)');
        grad.addColorStop(0.55, 'rgba(250, 204, 21, 0.4)');
        grad.addColorStop(1, 'rgba(250, 204, 21, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, glowR, 0, Math.PI * 2);
        ctx.fill();

        // 旋转十字星芒
        ctx.save();
        ctx.rotate(timeSec * 1.6);
        ctx.strokeStyle = 'rgba(254, 249, 195, 0.75)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(-14, 0); ctx.lineTo(14, 0);
        ctx.moveTo(0, -14); ctx.lineTo(0, 14);
        ctx.stroke();
        ctx.restore();

        // 立体双面金钻
        ctx.beginPath();
        ctx.moveTo(0, -13); ctx.lineTo(9.5, 0); ctx.lineTo(0, 13); ctx.lineTo(-9.5, 0); ctx.closePath();
        ctx.fillStyle = '#facc15';
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(0, -13); ctx.lineTo(0, 13); ctx.lineTo(-9.5, 0); ctx.closePath();
        ctx.fillStyle = '#fef08a';
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(0, -13); ctx.lineTo(9.5, 0); ctx.lineTo(0, 13); ctx.lineTo(-9.5, 0); ctx.closePath();
        ctx.stroke();
      } else {
        // 非己方神秘水晶：低调磨砂多面切割体（无金光、不泄密）
        ctx.beginPath();
        ctx.moveTo(0, -11.5); ctx.lineTo(8.5, 0); ctx.lineTo(0, 11.5); ctx.lineTo(-8.5, 0); ctx.closePath();
        ctx.fillStyle = '#475569';
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(0, -11.5); ctx.lineTo(0, 11.5); ctx.lineTo(-8.5, 0); ctx.closePath();
        ctx.fillStyle = '#64748b';
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = '#94a3b8';
        ctx.beginPath();
        ctx.moveTo(0, -11.5); ctx.lineTo(8.5, 0); ctx.lineTo(0, 11.5); ctx.lineTo(-8.5, 0); ctx.closePath();
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3.3 精致手绘 4 大搅局道具：烟雾弹 M / 伪装卡 D / 冰冻雷 F / 疾风靴 R
    for (const it of snap.items) {
      if (it.collected) continue;
      const bob = Math.cos(timeSec * 4 + it.x) * 2.2;
      ctx.save();
      ctx.translate(it.x, it.y + bob);

      let glowColor = 'rgba(56, 189, 248, 0.38)';
      let c1 = '#38bdf8', c2 = '#0369a1', iconTxt = '💨';
      if (it.type === 'DISGUISE') {
        glowColor = 'rgba(192, 132, 252, 0.42)';
        c1 = '#c084fc'; c2 = '#7e22ce'; iconTxt = '🎭';
      } else if (it.type === 'FREEZE') {
        glowColor = 'rgba(103, 232, 249, 0.48)';
        c1 = '#67e8f9'; c2 = '#0e7490'; iconTxt = '❄️';
      } else if (it.type === 'TURBO') {
        glowColor = 'rgba(250, 204, 21, 0.48)';
        c1 = '#fde047'; c2 = '#d97706'; iconTxt = '⚡';
      }

      const ig = ctx.createRadialGradient(0, 0, 3, 0, 0, 18);
      ig.addColorStop(0, glowColor);
      ig.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = ig;
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(-11, -11, 22, 22, 7) : ctx.rect(-11, -11, 22, 22);
      const bg = ctx.createLinearGradient(-11, -11, 11, 11);
      bg.addColorStop(0, c1);
      bg.addColorStop(1, c2);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.font = '13px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(iconTxt, 0, 1);
      ctx.restore();
    }

    // 3.35 第 3 关激光安全门 + 黄色联动踏板开关
    if (meta.laserGate) {
      const lg = meta.laserGate;
      ctx.save();
      ctx.beginPath();
      ctx.arc(lg.switchX, lg.switchY, lg.switchRadius, 0, Math.PI * 2);
      ctx.fillStyle = snap.gateOpen ? '#4ade80' : '#facc15';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
      ctx.font = '900 9.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0f172a';
      ctx.fillText(snap.gateOpen ? '已开' : '开激光', lg.switchX, lg.switchY + 3.5);

      if (!snap.gateOpen) {
        ctx.fillStyle = 'rgba(244, 63, 94, 0.28)';
        ctx.fillRect(lg.x + 6, lg.y, lg.w - 12, lg.h);
        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = 3.5;
        for (const ox of [12, 20, 28]) {
          ctx.beginPath();
          ctx.moveTo(lg.x + ox, lg.y + 2);
          ctx.lineTo(lg.x + ox, lg.y + lg.h - 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 3.36 第 4 关中央能源充电桩 + 地上能源核心 (E)
    if (meta.coreSocket) {
      const sk = meta.coreSocket;
      ctx.save();
      ctx.beginPath();
      ctx.arc(sk.x, sk.y, sk.radius, 0, Math.PI * 2);
      ctx.fillStyle = snap.doorUnlocked ? 'rgba(52, 211, 153, 0.35)' : 'rgba(56, 189, 248, 0.25)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = snap.doorUnlocked ? '#10b981' : '#0284c7';
      ctx.stroke();
      ctx.font = '900 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0f172a';
      ctx.fillText(`🔋 ${snap.coresDelivered || 0}/${snap.coresRequired || 2}`, sk.x, sk.y + 4);
      ctx.restore();
    }

    for (const c of (snap.cores || [])) {
      if (c.carrierId) continue;
      const bob = Math.sin(timeSec * 4.5 + c.x) * 2.5;
      ctx.save();
      ctx.translate(c.x, c.y + bob);
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(-10, -12, 20, 24, 5) : ctx.rect(-10, -12, 20, 24);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(-6, -3, 12, 6);
      ctx.font = '900 9.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0f172a';
      ctx.fillText('能源核', 0, -16);
      ctx.restore();
    }

    // 3.37 往复玩具电锯 + 潮玩机械怪 + 脉冲子弹
    for (const s of (snap.saws || [])) {
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.angle);
      ctx.beginPath();
      for (let i = 0; i < 16; i++) {
        const r = i % 2 === 0 ? 17 : 11;
        const a = (i * Math.PI) / 8;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath();
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 6, 0, Math.PI * 2);
      ctx.fillStyle = '#ef4444';
      ctx.fill();
      ctx.restore();
    }

    for (const m of (snap.monsters || [])) {
      ctx.save();
      ctx.translate(m.x, m.y);
      if (m.type === 'SPIDER') {
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2.2;
        for (const s of [-1, 1]) {
          for (let k = -1; k <= 1; k++) {
            const wag = Math.sin(timeSec * 16 + k * 2 + s) * 2.5;
            ctx.beginPath();
            ctx.moveTo(s * 6, k * 4);
            ctx.lineTo(s * 15, k * 6 + wag);
            ctx.stroke();
          }
        }
        ctx.beginPath();
        ctx.arc(0, 0, 11, 0, Math.PI * 2);
        ctx.fillStyle = m.hit ? '#ffffff' : '#7c3aed';
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#0f172a';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(Math.cos(m.angle) * 4, Math.sin(m.angle) * 4, 3.4, 0, Math.PI * 2);
        ctx.fillStyle = '#facc15';
        ctx.fill();
      } else if (m.type === 'ROLLER') {
        ctx.save();
        ctx.rotate(timeSec * 9);
        ctx.beginPath();
        for (let i = 0; i < 12; i++) {
          const r = i % 2 === 0 ? 15 : 11;
          const a = (i * Math.PI) / 6;
          if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
          else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fillStyle = m.hit ? '#ffffff' : '#f97316';
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#0f172a';
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.save();
        ctx.rotate(m.angle);
        ctx.fillStyle = '#334155';
        ctx.fillRect(5, -4, 13, 8);
        ctx.restore();
        ctx.beginPath();
        ctx.arc(0, 0, 13, 0, Math.PI * 2);
        ctx.fillStyle = m.hit ? '#ffffff' : '#0284c7';
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#0f172a';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#fb923c';
        ctx.fill();
      }
      if (m.hp < m.maxHp) {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(-13, -19, 26, 4);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(-12, -18, 24 * Math.max(0, m.hp / m.maxHp), 2);
      }
      ctx.restore();
    }

    for (const b of (snap.bullets || [])) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.isMonster ? 5.5 : 4.8, 0, Math.PI * 2);
      ctx.fillStyle = b.color;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.restore();
    }

    // 3.4 第 3 关高分王冠底座与地面王冠 K
    if (snap.crown && snap.crown.existsOnMap) {
      if (!snap.crown.spawned) {
        ctx.save();
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.55)';
        ctx.setLineDash([4, 4]);
        ctx.lineDashOffset = -timeSec * 16;
        ctx.beginPath();
        ctx.arc(snap.crown.x, snap.crown.y, 16, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(254, 240, 138, 0.85)';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('👑即将刷新', snap.crown.x, snap.crown.y + 4);
        ctx.restore();
      } else if (snap.crown.onGround) {
        const alpha = snap.crown.cooldown ? (Math.sin(timeSec * 22) > 0 ? 0.45 : 0.85) : 1;
        drawCrownIcon(snap.crown.x, snap.crown.y + Math.sin(timeSec * 5) * 2.5, 1.32, alpha);
      }
    }

    // 4. 翻滚体积感浓雾云团
    for (const smk of snap.smokes) {
      ctx.save();
      const grad = ctx.createRadialGradient(smk.x, smk.y, 16, smk.x, smk.y, smk.radius);
      grad.addColorStop(0, 'rgba(30, 41, 59, 0.92)');
      grad.addColorStop(0.68, 'rgba(51, 65, 85, 0.82)');
      grad.addColorStop(1, 'rgba(71, 85, 105, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(smk.x, smk.y, smk.radius, 0, Math.PI * 2);
      ctx.fill();

      // 6 团公转的立体柔雾云簇
      for (let k = 0; k < 6; k++) {
        const ang = timeSec * 0.45 + (k * Math.PI * 2) / 6;
        const px = smk.x + Math.cos(ang) * smk.radius * 0.45;
        const py = smk.y + Math.sin(ang) * smk.radius * 0.45;
        const cg = ctx.createRadialGradient(px, py, 4, px, py, smk.radius * 0.52);
        cg.addColorStop(0, 'rgba(100, 116, 139, 0.36)');
        cg.addColorStop(1, 'rgba(71, 85, 105, 0)');
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(px, py, smk.radius * 0.52, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.setLineDash([6, 6]);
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

    // 5.5 绘制冰冻雷/传送门/蹦床/空投环形冲击波
    for (let i = appState.ringWaves.length - 1; i >= 0; i--) {
      const rw = appState.ringWaves[i];
      rw.age += dt;
      if (rw.age >= rw.maxAge) {
        appState.ringWaves.splice(i, 1);
        continue;
      }
      const k = rw.age / rw.maxAge;
      const curR = 10 + (rw.maxR - 10) * (1 - Math.pow(1 - k, 2));
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = rw.color;
      ctx.lineWidth = (rw.lineWidth || 4) * (1 - k * 0.5);
      ctx.beginPath();
      ctx.arc(rw.x, rw.y, curR, 0, Math.PI * 2);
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
      } else if (p.isSelf && !p.escaped && !p.respawning && !p.knockback && !p.frozen && !p.jumping) {
        // 本人角色：本地立即预测位移与滑墙，消除跨国延迟带来的粘滞感
        const ix = appState.curInputX;
        const iy = appState.curInputY;
        const inputMag = Math.hypot(ix, iy);
        if (inputMag > 0.01) {
          let speed = BASE_SPEED;
          if (p.hasCrown) speed *= CROWN_SPEED_MULT;
          if (p.turbo) speed *= TURBO_SPEED_MULT;
          rp.rx += ix * speed * dt;
          rp.ry += iy * speed * dt;
          rp.rAngle = Math.atan2(iy, ix);
          resolveLocalWallCollisions(rp, grid);
        } else {
          rp.rAngle = p.facingAngle;
        }

        // 按实时 RTT 动态计算合理预测超前量，避免 200~350ms 跨海延迟下出现回拉感
        const rttSec = Math.min(0.45, Math.max(0.06, (appState.pingMs || 180) / 1000));
        const curMaxSpeed = p.turbo ? BASE_SPEED * TURBO_SPEED_MULT : BASE_SPEED;
        const allowedLead = Math.max(22, rttSec * curMaxSpeed + 14);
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
        // 其他玩家或本人被击退/腾空/传送/冰冻时：高速对齐服务端权威坐标
        const sinceSnap = Math.min(0.16, Math.max(0, (performance.now() - appState.lastSnapRecvAt) / 1000));
        const predTarget = {
          rx: p.x + (p.vx || 0) * sinceSnap,
          ry: p.y + (p.vy || 0) * sinceSnap
        };
        if (p.vx || p.vy) {
          resolveLocalWallCollisions(predTarget, grid);
        }
        const jump = Math.hypot(predTarget.rx - rp.rx, predTarget.ry - rp.ry);
        const k = (p.knockback || p.jumping) ? kbLerpK : remoteLerpK;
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

      // 无敌闪烁与 Q 弹果冻萌球渲染
      if (p.invuln && Math.sin(timeSec * 32) > 0.25) {
        ctx.save();
        ctx.globalAlpha = 0.45;
        drawSinglePlayer(p, rp, snap.self, timeSec);
        ctx.restore();
      } else {
        drawSinglePlayer(p, rp, snap.self, timeSec);
      }
    }

    for (const oldId of appState.renderPlayers.keys()) {
      if (!activeIds.has(oldId)) appState.renderPlayers.delete(oldId);
    }

    // 7. 粒子、环境飘浮星尘与飘字特效渲染
    const theme = meta.theme || 'ice';
    const moteColor =
      theme === 'lava' ? 'rgba(251, 146, 60, ' :
      theme === 'portal' ? 'rgba(34, 211, 238, ' :
      theme === 'bridge' ? 'rgba(216, 180, 254, ' :
      theme === 'royal' ? 'rgba(253, 224, 71, ' :
      'rgba(125, 211, 252, ';
    for (const m of ambientMotes) {
      m.x = (m.x + m.vx * dt + LOGIC_W) % LOGIC_W;
      m.y = (m.y + m.vy * dt + LOGIC_H) % LOGIC_H;
      const a = 0.14 + 0.18 * (0.5 + 0.5 * Math.sin(timeSec * 2.2 + m.phase));
      ctx.fillStyle = `${moteColor}${a.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      ctx.fill();
    }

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

    ctx.restore();
  }

  function drawSinglePlayer(p, rp, selfData, timeSec = 0) {
    const x = rp.rx;
    const y = rp.ry;
    const speedMag = p.isSelf
      ? Math.hypot(appState.curInputX, appState.curInputY) * BASE_SPEED
      : Math.hypot(p.vx || 0, p.vy || 0);
    const isMoving = speedMag > 25 && !p.inSmoke;

    // 走路或疾风靴加速时在脚下生成烟尘/金蓝残影颗粒
    if (p.turbo && !p.inSmoke && Math.random() < 0.45) {
      appState.particles.push({
        x: x + (Math.random() - 0.5) * 10,
        y: y + (Math.random() - 0.5) * 10,
        vx: -Math.cos(rp.rAngle) * 45,
        vy: -Math.sin(rp.rAngle) * 45,
        color: Math.random() < 0.5 ? '#fde047' : '#22d3ee',
        size: 3.2 + Math.random() * 2,
        age: 0,
        maxAge: 0.26
      });
    } else if (isMoving && Math.random() < 0.14) {
      appState.particles.push({
        x: x + (Math.random() - 0.5) * 6,
        y: y + PLAYER_R - 2,
        vx: (Math.random() - 0.5) * 18,
        vy: (Math.random() - 0.5) * 14,
        color: 'rgba(226, 232, 240, 0.55)',
        size: 2.2 + Math.random() * 1.8,
        age: 0,
        maxAge: 0.28
      });
    }

    ctx.save();

    // 疾风靴生效金色气场光环
    if (p.turbo && !p.inSmoke) {
      ctx.beginPath();
      ctx.arc(x, y, PLAYER_R + 7 + Math.sin(timeSec * 16) * 2, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }

    // 本人脚下定位光圈（在浓雾中也只有自己知道自己在哪）
    if (p.isSelf) {
      ctx.beginPath();
      ctx.arc(x, y, PLAYER_R + 6, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.65)';
      ctx.setLineDash([4, 3]);
      ctx.lineDashOffset = -timeSec * 18;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 底部柔和落地投影（腾空跳跃时影子缩小拉远，突出高度感）
    const airScale = p.jumping ? 1.24 : 1.0;
    const airLift = p.jumping ? -10 : 0;
    ctx.beginPath();
    ctx.ellipse(x, y + PLAYER_R + (p.jumping ? 7 : 2), PLAYER_R * (p.jumping ? 0.68 : 0.94), p.jumping ? 3.5 : 5.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = p.jumping ? 'rgba(2, 5, 16, 0.34)' : 'rgba(2, 5, 16, 0.54)';
    ctx.fill();

    // 3D 小豆人左右交替迈动的可爱小短脚
    const stride = isMoving && !p.frozen ? Math.sin(timeSec * 18) * 3.5 : 0;
    const fxFoot = Math.cos(rp.rAngle);
    const fyFoot = Math.sin(rp.rAngle);
    const pxFoot = -fyFoot;
    const pyFoot = fxFoot;
    for (const side of [-1, 1]) {
      const stepOff = side * stride;
      const footX = x + pxFoot * side * 5.2 + fxFoot * stepOff;
      const footY = y + airLift + PLAYER_R - 1.5 + pyFoot * side * 2.4 + fyFoot * stepOff * 0.5;
      ctx.beginPath();
      ctx.arc(footX, footY, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = p.inSmoke ? '#334155' : p.avatarColor;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = p.inSmoke ? '#94a3b8' : '#ffffff';
      ctx.stroke();
    }

    // Q 弹果冻挤压弹性动画（移动时轻快起伏，腾空放大）
    const bounce = isMoving && !p.frozen ? Math.sin(timeSec * 16 + x * 0.08) : Math.sin(timeSec * 3.2 + y * 0.05) * 0.25;
    const scaleX = (1 - bounce * 0.06) * airScale;
    const scaleY = (1 + bounce * 0.06) * airScale;
    const hopY = (isMoving && !p.frozen ? -Math.abs(bounce) * 2.4 : 0) + airLift;

    ctx.save();
    ctx.translate(x, y + hopY);
    ctx.scale(scaleX, scaleY);

    // 雾外：根据 playerId 绘制可爱的随机小装饰（纯外观，与阵营完全无关！）
    if (!p.inSmoke) {
      const accType = (p.id.charCodeAt(p.id.length - 1) || 0) % 4;
      if (accType === 0) {
        // 萌系绿芽苗
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, -PLAYER_R);
        ctx.quadraticCurveTo(1, -PLAYER_R - 6, 5, -PLAYER_R - 8);
        ctx.stroke();
        ctx.fillStyle = '#4ade80';
        ctx.beginPath();
        ctx.ellipse(6, -PLAYER_R - 8, 4, 2.2, -0.4, 0, Math.PI * 2);
        ctx.fill();
      } else if (accType === 1) {
        // 可爱双猫耳
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(s * 5, -PLAYER_R + 2);
          ctx.lineTo(s * 10, -PLAYER_R - 5);
          ctx.lineTo(s * 11, -PLAYER_R + 4);
          ctx.closePath();
          ctx.fillStyle = p.avatarColor;
          ctx.fill();
          ctx.lineWidth = 1.8;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
        }
      } else if (accType === 2) {
        // 俏皮小圆呆毛
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(0, -PLAYER_R);
        ctx.quadraticCurveTo(-3, -PLAYER_R - 6, 2, -PLAYER_R - 7);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(3, -PLAYER_R - 7, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = '#fde047';
        ctx.fill();
      } else {
        // 小恶魔/萌角装饰
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.arc(s * 7.5, -PLAYER_R + 1, 3.6, 0, Math.PI * 2);
          ctx.fillStyle = p.avatarColor;
          ctx.fill();
          ctx.lineWidth = 1.8;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
        }
      }
    }

    // 角色圆球主体（浓雾内统一变为深灰色无名圆球）
    ctx.beginPath();
    ctx.arc(0, 0, PLAYER_R, 0, Math.PI * 2);
    ctx.fillStyle = p.inSmoke ? '#475569' : p.avatarColor;
    ctx.fill();

    if (!p.inSmoke) {
      // 立体糖果果冻暗部渐变 + 顶部柔和月牙高光
      const shade = ctx.createRadialGradient(-4, -5, 2, 0, 0, PLAYER_R + 2);
      shade.addColorStop(0, 'rgba(255, 255, 255, 0.42)');
      shade.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
      shade.addColorStop(1, 'rgba(15, 23, 42, 0.3)');
      ctx.fillStyle = shade;
      ctx.fill();

      ctx.beginPath();
      ctx.ellipse(-4, -6.5, 4.8, 2.3, -0.45, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(0, 0, PLAYER_R, 0, Math.PI * 2);
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = p.inSmoke ? '#94a3b8' : '#ffffff';
    ctx.stroke();

    // 雾外绘制会眨眼的大眼睛与萌萌腮红（被击退时变晕眩惊讶表情！）
    if (!p.inSmoke) {
      const fx = Math.cos(rp.rAngle);
      const fy = Math.sin(rp.rAngle);
      const px = -fy;
      const py = fx;

      const blinkPhase = (timeSec + (p.id.charCodeAt(p.id.length - 1) || 0) * 0.7) % 3.8;
      const isBlinking = blinkPhase > 3.68;

      for (const side of [-1, 1]) {
        const ex = fx * 4.2 + px * side * 4.5;
        const ey = fy * 4.2 + py * side * 4.5;

        // 粉红小腮红
        ctx.beginPath();
        ctx.arc(ex - fx * 1.4 + px * side * 2.2, ey - fy * 1.4 + py * side * 2.2 + 2.2, 2.3, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(244, 63, 94, 0.44)';
        ctx.fill();

        if (p.knockback) {
          // 被推飞晕眩 >< 表情
          ctx.beginPath();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.8;
          ctx.moveTo(ex - 2.4, ey - 2);
          ctx.lineTo(ex + 2.4, ey + 2);
          ctx.moveTo(ex + 2.4, ey - 2);
          ctx.lineTo(ex - 2.4, ey + 2);
          ctx.stroke();
        } else if (isBlinking) {
          ctx.beginPath();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.6;
          ctx.moveTo(ex - 2.4, ey);
          ctx.lineTo(ex + 2.4, ey);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(ex, ey, 3.6, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();

          const pupilX = ex + fx * 1.3;
          const pupilY = ey + fy * 1.3;
          ctx.beginPath();
          ctx.arc(pupilX, pupilY, 1.9, 0, Math.PI * 2);
          ctx.fillStyle = '#0f172a';
          ctx.fill();

          ctx.beginPath();
          ctx.arc(pupilX - 0.7, pupilY - 0.7, 0.8, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
        }
      }

      // 被推飞时头顶冒出两颗转圈小金星
      if (p.knockback) {
        for (let s = 0; s < 2; s++) {
          const sa = timeSec * 12 + s * Math.PI;
          ctx.fillStyle = '#fde047';
          ctx.beginPath();
          ctx.arc(Math.cos(sa) * 10, -PLAYER_R - 4 + Math.sin(sa) * 3, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();

    // 被冰冻雷冻住时：半透明六角寒冰结晶壳罩住全身
    if (p.frozen) {
      ctx.save();
      ctx.translate(x, y + hopY);
      ctx.beginPath();
      ctx.moveTo(-14, -12);
      ctx.lineTo(0, -19);
      ctx.lineTo(15, -10);
      ctx.lineTo(14, 13);
      ctx.lineTo(-14, 13);
      ctx.closePath();
      ctx.fillStyle = 'rgba(103, 232, 249, 0.45)';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#cffafe';
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-7, -10);
      ctx.lineTo(3, -3);
      ctx.moveTo(-5, 3);
      ctx.lineTo(7, -5);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    // 雾外头顶王冠、能源核、血条/倒地SOS救援弧、伪装角标、昵称与快捷喊话气泡
    if (p.downed) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, 20 + Math.sin(timeSec * 9) * 3, 0, Math.PI * 2);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2.6;
      ctx.stroke();
      if (p.revivePct > 0) {
        ctx.beginPath();
        ctx.arc(x, y, 24, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p.revivePct);
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 4.5;
        ctx.stroke();
      }
      ctx.restore();
    }

    if (!p.inSmoke) {
      if (p.carryingCore && !p.downed) {
        ctx.save();
        ctx.translate(x, y + hopY - PLAYER_R - 10);
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(-8, -9, 16, 18, 4) : ctx.rect(-8, -9, 16, 18);
        ctx.fillStyle = '#38bdf8';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#0f172a';
        ctx.stroke();
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(-4, -2, 8, 4);
        ctx.restore();
      }

      if (typeof p.hp === 'number' && p.hp < 100 && !p.downed) {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(x - 14, y - PLAYER_R - 17, 28, 4);
        ctx.fillStyle = p.hp <= 35 ? '#ef4444' : '#22c55e';
        ctx.fillRect(x - 13, y - PLAYER_R - 16, 26 * Math.max(0, p.hp / 100), 2);
      }

      if (p.hasCrown) {
        drawCrownIcon(x, y + hopY - PLAYER_R - 11, 1.0, 1);
      }

      if (p.isSelf && selfData && selfData.disguiseActive) {
        ctx.font = '12px sans-serif';
        ctx.fillText('🎭', x + PLAYER_R + 6, y - 6);
      }

      if (p.displayName) {
        const nameY = p.hasCrown || p.carryingCore ? y - PLAYER_R - 23 : y - PLAYER_R - 9;
        ctx.font = '900 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.lineWidth = 3.2;
        const nTxt = p.downed ? `🆘 ${p.displayName} (${p.bleedoutLeft}s)` : p.displayName;
        ctx.strokeText(nTxt, x, nameY);
        ctx.fillStyle = p.downed ? '#dc2626' : p.isSelf ? '#0284c7' : '#0f172a';
        ctx.fillText(nTxt, x, nameY);
      }

      if (p.chatText) {
        ctx.save();
        ctx.font = '900 11px "Microsoft YaHei", sans-serif';
        const tw = ctx.measureText(p.chatText).width + 14;
        const bx = x - tw / 2;
        const by = y - PLAYER_R - 46;
        ctx.fillStyle = p.chatTone === 'sos' ? '#ffe4e6' : p.chatTone === 'accuse' || p.chatTone === 'sus' ? '#fef08a' : '#ffffff';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(bx, by, tw, 21, 9) : ctx.rect(bx, by, tw, 21);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0f172a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.chatText, x, by + 10.5);
        ctx.restore();
      } else if (p.emote && EMOTE_MAP[p.emote]) {
        const bx = x + 17;
        const by = y - 19;
        ctx.beginPath();
        ctx.arc(bx, by, 11.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.lineWidth = 1.6;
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
    } else if (e.code === 'KeyJ') {
      e.preventDefault();
      if (!e.repeat) fireCampaignShoot(true);
    } else if (e.code === 'KeyE') {
      e.preventDefault();
      if (!e.repeat) socket.emit('playerAction', { type: 'useItem' });
    } else if (['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6'].includes(e.code)) {
      const num = e.code.replace('Digit', '');
      socket.emit('playerAction', { type: 'quickChat', key: num });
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

  function fireCampaignShoot(autoAim = false, customAim = null) {
    sfx.ensure();
    const snap = appState.snapshot;
    let aim = customAim;
    if (aim === null && snap) {
      const me = snap.players.find(p => p.isSelf);
      if (me) {
        const rp = appState.renderPlayers.get(me.id) || { rx: me.x, ry: me.y, rAngle: me.facingAngle };
        aim = rp.rAngle;
        if (autoAim && snap.monsters && snap.monsters.length > 0) {
          let bestD = 320;
          for (const m of snap.monsters) {
            const d = Math.hypot(m.x - rp.rx, m.y - rp.ry);
            if (d < bestD) { bestD = d; aim = Math.atan2(m.y - rp.ry, m.x - rp.rx); }
          }
        }
      }
    }
    socket.emit('playerAction', { type: 'shoot', aim });
  }

  // 鼠标左键点击画布瞄准发射脉冲枪清怪
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || appState.screen !== 'game') return;
    const snap = appState.snapshot;
    if (!snap || snap.state !== 'PLAYING') return;
    const rect = canvas.getBoundingClientRect();
    const wx = ((e.clientX - rect.left) / rect.width) * LOGIC_W;
    const wy = ((e.clientY - rect.top) / rect.height) * LOGIC_H;
    const me = snap.players.find(p => p.isSelf);
    if (me) {
      const rp = appState.renderPlayers.get(me.id) || { rx: me.x, ry: me.y };
      fireCampaignShoot(false, Math.atan2(wy - rp.ry, wx - rp.rx));
    }
  });

  if ($('btn-touch-shoot')) {
    let lastShot = 0;
    const trigShot = (e) => {
      if (e.cancelable) e.preventDefault();
      const now = performance.now();
      if (now - lastShot < 140) return;
      lastShot = now;
      fireCampaignShoot(true);
    };
    $('btn-touch-shoot').addEventListener('pointerdown', trigShot);
    $('btn-touch-shoot').addEventListener('click', trigShot);
  }

  // 桌面端右下角街机技能盘点击也可直接触发射击、推搡与使用道具
  if ($('pc-btn-shoot')) {
    $('pc-btn-shoot').addEventListener('click', () => fireCampaignShoot(true));
  }
  if ($('pc-btn-push')) {
    $('pc-btn-push').addEventListener('click', () => sendPushWithLocalFeedback());
  }
  if ($('pc-btn-item')) {
    $('pc-btn-item').addEventListener('click', () => {
      sfx.ensure();
      socket.emit('playerAction', { type: 'useItem' });
    });
  }

  // 快捷喊话气泡按钮
  document.querySelectorAll('.emote-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      sfx.ensure();
      if (btn.dataset.chat) {
        socket.emit('playerAction', { type: 'quickChat', key: btn.dataset.chat });
      } else if (btn.dataset.emote) {
        socket.emit('playerAction', { type: 'emote', emote: btn.dataset.emote });
      }
    });
  });

  // ======================== 11. 按钮与表单事件绑定 ========================
  // 首页「玩法图鉴」弹窗开关
  const guideOverlay = $('overlay-guide');
  if ($('btn-open-guide') && guideOverlay) {
    $('btn-open-guide').addEventListener('click', () => {
      sfx.ensure();
      guideOverlay.classList.remove('hidden');
    });
    $('btn-close-guide').addEventListener('click', () => {
      guideOverlay.classList.add('hidden');
    });
    guideOverlay.addEventListener('click', (e) => {
      if (e.target === guideOverlay) guideOverlay.classList.add('hidden');
    });
  }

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

  if ($('btn-rounds-5')) {
    $('btn-rounds-5').addEventListener('click', () => {
      socket.emit('updateMatchRounds', { rounds: 5 });
    });
  }
  if ($('btn-rounds-3')) {
    $('btn-rounds-3').addEventListener('click', () => {
      socket.emit('updateMatchRounds', { rounds: 3 });
    });
  }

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
    preloadGameTextures();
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
