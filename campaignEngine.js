/**
 * server.js
 * 《表面队友》(Surface Teammates) 权威服务端
 * - 房间管理、断线重连(30s保留)、房主阵营配比校验、单人调试AI补齐
 * - 20Hz 物理碰撞、推搡击退、A/B联动踏板、定时尖刺/深渊、同心扫描圈、烟雾弹/伪装卡、王冠
 * - 严格的按 Socket 防泄密状态裁剪（Per-Socket Projection）
 */

const {
  GRID_COLS,
  GRID_ROWS,
  TILE_SIZE,
  CANVAS_WIDTH,
  CANVAS_HEIGHT,
  TEAMS,
  AVATAR_COLORS,
  QUICK_CHATS,
  ITEM_TYPES,
  SIDE_QUESTS,
  RAW_LEVELS,
  getLevelSequence,
  parseLevel
} = require('./levels');

function attachCampaignNamespace(io) {

// ======================== 核心物理与玩法常量 ========================
const TICK_RATE = 20;
const DT = 1 / TICK_RATE;               // 0.05s
const PLAYER_RADIUS = 13;               // 玩家碰撞半径 13px
const PLAYER_MAX_HP = 100;              // 玩家血量 100（归零进入 12s 倒地 SOS 救援态）
const BASE_SPEED = 180;                 // 基础移速 180 px/s
const CROWN_SPEED_MULT = 0.8;           // 持王冠减速 20%
const CARRY_SPEED_MULT = 0.82;          // 搬运能源核心减速 18% 且无法开枪
const SHOOT_COOLDOWN = 0.34;            // 脉冲枪射速冷却 0.34s
const BULLET_SPEED = 540;               // 脉冲弹飞行速度 540 px/s
const BULLET_DMG = 35;                  // 单发对机械怪伤害
const REVIVE_TIME = 1.8;                // 队友贴近 1.8s 拉起倒地同伴
const BLEEDOUT_TIME = 12.0;             // 倒地等待救援最长时间（超时回出生点扣15分）
const PUSH_COOLDOWN = 4.0;              // 推搡冷却 4.0s
const PUSH_RADIUS = 65;                 // 推搡扇形半径 65px
const PUSH_HALF_ANGLE = (55 * Math.PI) / 180; // 110° 扇形半角 55°
const KNOCKBACK_DURATION = 0.25;        // 击退持续 0.25s
const KNOCKBACK_SPEED = 400;            // 400 px/s * 0.25s = 100px (2.5格)
const CROWN_SPAWN_DELAY = 10.0;         // 王冠关开局 10s 刷王冠
const CROWN_DROP_COOLDOWN = 1.2;        // 王冠被撞落后 1.2s 拾取冷却
const SMOKE_RADIUS = 130;               // 烟雾半径 130px
const SMOKE_DURATION = 4.5;             // 烟雾持续 4.5s
const FREEZE_RADIUS = 115;              // 冰冻雷爆炸半径 115px
const FREEZE_DURATION = 2.2;            // 冰冻持续 2.2s
const TURBO_DURATION = 4.5;             // 疾风靴持续 4.5s
const TURBO_SPEED_MULT = 1.45;          // 疾风靴加速 +45%
const PORTAL_COOLDOWN = 2.5;            // 传送门冷却 2.5s
const JUMP_DURATION = 0.24;             // 弹射蹦床腾空 0.24s（可飞跃深渊/尖刺）
const JUMP_SPEED = 520;                 // 弹射速度 520 px/s (~125px 约 3 格)
const JUMP_COOLDOWN = 1.0;              // 蹦床冷却 1.0s
const AIRDROP_TIME = 25.0;              // 每关第 25s 触发中场黄金宝箱空投
const DOOR_HOLD_REQUIRED = 2.0;         // A/B 踏板维持 2.0s 解锁大门（松手缓慢回退）
const SCAN_HOLD_REQUIRED = 2.0;         // 扫描圈维持 2.0s 触发
const SCAN_COOLDOWN_TIME = 8.0;         // 扫描圈冷却 8.0s
const RESPAWN_DELAY = 2.0;              // 掉坑/踩刺重生耗时 2.0s
const INVULN_DURATION = 1.5;            // 重生后无敌闪烁 1.5s
const ROUND_INTRO_TIME = 5.0;           // 开局私密提示 5s
const ROUND_PLAY_TIME = 90.0;           // 每关限时 90s（更充裕的三幕节奏）
const ROUND_RESULT_TIME = 6.0;          // 小局结算展示 6s
const DEDUCTION_VOTE_TIME = 30.0;       // 终局认亲投票 30s
const RECONNECT_GRACE_MS = 30000;       // 断线保留位置 30s

// 内存房间表: roomCode -> Room
const rooms = new Map();
// socket.id -> { roomCode, playerId }
const socketIndex = new Map();

const AI_NAMES = ['机智阿呆(AI)', '摸鱼小圆(AI)', '演技派(AI)', '闪电球(AI)', '迷糊豆(AI)'];

// ======================== 工具函数 ========================

function randomRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
  } while (rooms.has(code));
  return code;
}

function randomToken() {
  return 'tok_' + Math.random().toString(36).slice(2, 11) + Date.now().toString(36);
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function shuffle(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * 默认自动平衡阵营人数配置
 */
function getDefaultTeamConfig(count) {
  switch (count) {
    case 3: return [2, 1];
    case 4: return [2, 2];
    case 5: return [3, 2];
    case 6: return [3, 3];
    case 7: return [4, 3];
    case 8: return [4, 4];
    default:
      if (count < 3) return [2, 1];
      return [Math.ceil(count / 2), Math.floor(count / 2)];
  }
}

/**
 * 严格校验阵营人数配比（符合规格书第 4 节）
 * 1. 总人数 3 ~ 8 人
 * 2. 至少存在 2 个阵营（支持 2 或 3 阵营）
 * 3. 当总人数 > 4 人时，任意启用阵营人数 >= 2
 */
function validateTeamConfig(totalPlayers, rawSizes) {
  if (totalPlayers < 3 || totalPlayers > 8) {
    return { valid: false, reason: '房间总人数需在 3 ~ 8 人之间才可开局' };
  }
  if (!Array.isArray(rawSizes)) {
    return { valid: false, reason: '阵营配置格式无效' };
  }
  const sizes = rawSizes.map(n => Number(n) || 0).filter(n => n > 0);
  if (sizes.length < 2 || sizes.length > 3) {
    return { valid: false, reason: '至少需要 2 个阵营（最多支持 3 个阵营）' };
  }
  const sum = sizes.reduce((a, b) => a + b, 0);
  if (sum !== totalPlayers) {
    return { valid: false, reason: `各阵营人数之和(${sum})必须等于当前玩家总数(${totalPlayers})` };
  }
  const minPerTeam = totalPlayers > 4 ? 2 : 1;
  for (const s of sizes) {
    if (s < minPerTeam) {
      return {
        valid: false,
        reason: totalPlayers > 4
          ? '当总人数大于 4 人时，任意阵营人数至少为 2 人'
          : '每个启用阵营至少需要 1 人'
      };
    }
  }
  return { valid: true, sizes };
}

/**
 * 生成阵营格局公屏文案（降序排列，绝不绑定颜色，防独狼泄密）
 */
function formatPatternText(sizes) {
  const sorted = sizes.slice().sort((a, b) => b - a);
  return sorted.map(n => `${n}人`).join(' vs ');
}

/**
 * 获取定时尖刺当前阶段
 * 3.0s 安全 -> 0.8s 预警 -> 2.0s 激活 (周期 5.8s)
 */
function getSpikeState(elapsedTime) {
  const cycle = 5.8;
  const t = elapsedTime % cycle;
  if (t < 3.0) return { phase: 'SAFE', progress: t / 3.0 };
  if (t < 3.8) return { phase: 'WARN', progress: (t - 3.0) / 0.8 };
  return { phase: 'ACTIVE', progress: (t - 3.8) / 2.0 };
}

// ======================== 房间与玩家数据结构 ========================

function createPlayer({ id, name, sessionToken, socketId, avatarColor, isAI = false }) {
  return {
    id,
    name: name.slice(0, 12),
    sessionToken,
    socketId,
    isAI,
    connected: true,
    disconnectTimer: null,
    avatarColor,

    // 阵营（仅服务端持有，结算前绝不对外广播）
    teamId: 1,

    // 累计与小局分数
    bankedScore: 0,
    roundScore: 0,
    voteBonus: 0,
    voteCorrect: false,

    // 局内空间与物理状态
    x: 400,
    y: 480,
    vx: 0,
    vy: 0,
    inputX: 0,
    inputY: 0,
    facingAngle: -Math.PI / 2,
    hp: PLAYER_MAX_HP,
    downed: false,
    bleedoutTimer: 0,
    reviveProgress: 0,
    shootCooldown: 0,
    carryingCoreId: null,
    pushCooldown: 0,
    knockbackTimer: 0,
    knockbackVx: 0,
    knockbackVy: 0,
    freezeTimer: 0,
    turboTimer: 0,
    portalCooldown: 0,
    jumpAirTimer: 0,
    jumpCooldown: 0,
    jumpVx: 0,
    jumpVy: 0,
    respawnTimer: 0,
    invulnTimer: 0,
    escaped: false,
    escapeOrder: 0,
    inSmoke: false,
    lastSafePos: { x: 400, y: 480 },

    // 道具、王冠与表情
    heldItem: null,         // 'SMOKE' | 'DISGUISE' | 'FREEZE' | 'TURBO' | null
    disguiseActive: false,  // 伪装卡激活态（仅自己可见）
    hasCrown: false,
    emote: null,            // '1' | '2' | '3' | '4' | null
    emoteTimer: 0,
    chatText: null,
    chatTone: 'coop',
    chatTimer: 0,

    // 秘密副任务
    sideQuest: null,        // { id, title, desc, target, reward, progress, completed }
    roundStats: {
      pushes: 0,
      coins: 0,
      scansJoined: 0,
      deaths: 0,
      itemsUsed: 0,
      kills: 0,
      heldPlateUnlock: false
    },

    // 全局统计（用于终局趣味称号）
    stats: {
      totalPushes: 0,
      pushedTeammates: 0,
      deaths: 0,
      coinsCollected: 0,
      guessedRightByOthers: 0
    },

    // 终局认亲投票
    vote: {
      submitted: false,
      isLoneWolf: false,
      selectedIds: []
    },

    // AI 专用内部状态
    ai: isAI ? {
      rethinkTimer: 0,
      targetX: 400,
      targetY: 480,
      path: [],
      voteDelay: 1.5 + Math.random() * 2.0,
      emoteCooldown: 3 + Math.random() * 6
    } : null
  };
}

function pickUnusedAvatarColor(room) {
  const used = new Set(room.players.map(p => p.avatarColor));
  const candidates = AVATAR_COLORS.filter(c => !used.has(c));
  const pool = candidates.length > 0 ? candidates : AVATAR_COLORS;
  return pool[Math.floor(Math.random() * pool.length)];
}

function createRoom(hostName, existingToken, soloDebug = false) {
  const code = randomRoomCode();
  const room = {
    code,
    state: 'LOBBY', // LOBBY | ROUND_INTRO | PLAYING | ROUND_RESULT | DEDUCTION_VOTE | FINAL_RESULT
    hostId: null,
    soloDebugMode: false, // 默认关闭 AI 调试模式（真人和朋友玩时无 AI）
    matchRounds: 5,       // 默认 5 关完整派对模式，房主可切换为 3 关快速模式
    levelSeq: getLevelSequence(5),
    autoTeamBalance: true,
    teamConfig: [2, 1],
    activeTeamCount: 2,
    patternText: '2人 vs 1人',
    teamPattern: [2, 1],

    players: [],
    playerSeq: 1,

    // 关卡与计时器
    levelIndex: 0,
    level: null,
    stateTimer: 0,
    levelElapsed: 0,
    airdropSpawned: false,

    // 关卡内动态机制状态
    doorUnlocked: false,
    doorProgress: 0,
    plateAActive: false,
    plateBActive: false,
    scanProgress: 0,
    scanCooldown: 0,
    scanOccupancy: 0,
    spikePhase: 'SAFE',
    escapeSeq: 0,
    smokes: [], // { id, x, y, radius, timer }
    monsters: [],
    bullets: [],
    saws: [],
    gateOpen: false,
    coresDelivered: 0,
    monsterSeq: 1,
    bulletSeq: 1,
    monsterSpawnTimer: 6.0,
    crown: {
      existsOnMap: false,
      spawned: false,
      x: 0,
      y: 0,
      holderId: null,
      pickupCooldown: 0
    },
    lastRoundSummary: null,
    finalSummary: null,

    // 瞬时视觉/音效事件队列（当前 tick 下发后清空）
    pendingEvents: [], // { type, x, y, angle, text, color, targetPlayerId, sound }
    banner: null       // { id, text, style, expiresAt }
  };

  const token = existingToken || randomToken();
  const host = createPlayer({
    id: `p_${room.playerSeq++}`,
    name: hostName || '玩家1',
    sessionToken: token,
    socketId: null,
    avatarColor: AVATAR_COLORS[0],
    isAI: false
  });
  room.players.push(host);
  room.hostId = host.id;

  rooms.set(code, room);

  if (soloDebug) {
    setSoloDebugBots(room, true);
  }
  syncRoomTeamConfig(room);
  return { room, player: host };
}

/**
 * 开启或关闭大厅“单人调试快捷补齐 AI 机器人”（默认关闭）
 */
function setSoloDebugBots(room, enabled) {
  if (room.state !== 'LOBBY') return;
  room.soloDebugMode = Boolean(enabled);

  if (!room.soloDebugMode) {
    // 关闭时移除所有 AI 机器人
    room.players = room.players.filter(p => !p.isAI);
  } else {
    // 开启时自动补齐至少 2 个 AI（使房间总人数达到至少 3 人）
    let aiIdx = 0;
    while (room.players.length < 3 || room.players.filter(p => p.isAI).length < 2) {
      if (room.players.length >= 8) break;
      const aiName = AI_NAMES[aiIdx % AI_NAMES.length];
      aiIdx++;
      if (room.players.some(p => p.name === aiName)) continue;
      const bot = createPlayer({
        id: `bot_${room.playerSeq++}`,
        name: aiName,
        sessionToken: randomToken(),
        socketId: null,
        avatarColor: pickUnusedAvatarColor(room),
        isAI: true
      });
      room.players.push(bot);
      if (room.players.length >= 3) break;
    }
  }
  syncRoomTeamConfig(room);
}

/**
 * 人数变化时同步/修正阵营人数配比
 */
function syncRoomTeamConfig(room) {
  const count = room.players.length;
  if (room.autoTeamBalance) {
    room.teamConfig = getDefaultTeamConfig(count);
    return;
  }
  const check = validateTeamConfig(count, room.teamConfig);
  if (!check.valid) {
    room.autoTeamBalance = true;
    room.teamConfig = getDefaultTeamConfig(count);
  }
}

function addRoomBanner(room, text, style = 'info', durationMs = 4200) {
  room.banner = {
    id: `bn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    text,
    style,
    expiresAt: Date.now() + durationMs
  };
}

function pushEvent(room, evt) {
  room.pendingEvents.push(evt);
}

// ======================== 游戏流程控制 ========================

/**
 * 开局：校验人数与阵营配置，随机分配阵营（颜色与人数随机映射防泄密）
 */
function startNewMatch(room) {
  const total = room.players.length;
  const check = validateTeamConfig(total, room.teamConfig);
  if (!check.valid) {
    return { ok: false, error: check.reason };
  }

  const sizes = check.sizes; // 例如 [2, 1] 或 [2, 2, 2]
  room.activeTeamCount = sizes.length;
  room.teamPattern = sizes.slice().sort((a, b) => b - a);
  room.patternText = formatPatternText(sizes);

  // 关键防泄密：将各阵营颜色 ID (1..activeTeamCount) 与人数槽位随机打乱绑定！
  // 这样在 2v1 局中，红队可能是 2 人也可能是 1 人，独狼看到自己的颜色也无法得知自己是不是独狼
  const teamIds = shuffle(Array.from({ length: sizes.length }, (_, i) => i + 1));
  const assignmentPool = [];
  for (let i = 0; i < sizes.length; i++) {
    const tId = teamIds[i];
    for (let k = 0; k < sizes[i]; k++) {
      assignmentPool.push(tId);
    }
  }
  const shuffledAssignments = shuffle(assignmentPool);
  const shuffledColors = shuffle(AVATAR_COLORS);

  room.players.forEach((p, idx) => {
    p.teamId = shuffledAssignments[idx];
    // 重新洗牌外观皮肤颜色，彻底杜绝按颜色猜阵营
    p.avatarColor = shuffledColors[idx % shuffledColors.length];
    p.bankedScore = 0;
    p.roundScore = 0;
    p.voteBonus = 0;
    p.voteCorrect = false;
    p.stats = {
      totalPushes: 0,
      pushedTeammates: 0,
      deaths: 0,
      coinsCollected: 0,
      guessedRightByOthers: 0
    };
    p.vote = {
      submitted: false,
      isLoneWolf: false,
      selectedIds: []
    };
  });

  room.levelSeq = getLevelSequence(room.matchRounds);
  room.finalSummary = null;
  room.lastRoundSummary = null;
  beginRoundIntro(room, 0);
  return { ok: true };
}

/**
 * 为每位玩家随机分配本关秘密副任务（控制金币任务数量确保物理可完成）
 */
function assignSideQuests(room) {
  let coinQuestCount = 0;
  let lastGoalCount = 0;
  for (const p of room.players) {
    const candidates = SIDE_QUESTS.filter(q => {
      if (q.id === 'COLLECT_COINS' && coinQuestCount >= 1) return false;
      if (q.id === 'LAST_GOAL' && lastGoalCount >= 2) return false;
      return true;
    });
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    if (chosen.id === 'COLLECT_COINS') coinQuestCount++;
    if (chosen.id === 'LAST_GOAL') lastGoalCount++;
    p.sideQuest = {
      id: chosen.id,
      title: chosen.title,
      desc: chosen.desc,
      target: chosen.target,
      reward: chosen.reward,
      progress: 0,
      completed: false,
      rewarded: false
    };
  }
}

/**
 * 进入第 levelIndex 关的 5 秒私密开局提示 (ROUND_INTRO)
 */
function beginRoundIntro(room, seqIndex) {
  room.levelIndex = seqIndex;
  const rawIndex = room.levelSeq[seqIndex] !== undefined ? room.levelSeq[seqIndex] : seqIndex;
  const totalRounds = room.levelSeq.length;
  room.level = parseLevel(rawIndex, room.activeTeamCount, room.players.length, seqIndex + 1, totalRounds);
  room.state = 'ROUND_INTRO';
  room.stateTimer = ROUND_INTRO_TIME;
  room.levelElapsed = 0;
  room.airdropSpawned = false;

  room.doorUnlocked = false;
  room.doorProgress = 0;
  room.plateAActive = false;
  room.plateBActive = false;
  room.scanProgress = 0;
  room.scanCooldown = 0;
  room.scanOccupancy = 0;
  room.spikePhase = 'SAFE';
  room.escapeSeq = 0;
  room.smokes = [];
  room.monsters = [];
  room.bullets = [];
  room.gateOpen = false;
  room.coresDelivered = 0;
  room.monsterSpawnTimer = 7.0;
  room.saws = (room.level.sawTracks || []).map(tr => ({
    id: tr.id, x: tr.x1, y: tr.y1, angle: 0, t: tr.phase || 0
  }));
  // 刷新本关初始潮玩机械怪
  for (const ms of (room.level.monsterSpawns || [])) {
    spawnCampaignMonster(room, ms.type, ms.x, ms.y);
  }
  room.pendingEvents = [];
  room.banner = null;

  room.crown = {
    existsOnMap: Boolean(room.level.crownSpawn),
    spawned: false,
    x: room.level.crownSpawn ? room.level.crownSpawn.x : 0,
    y: room.level.crownSpawn ? room.level.crownSpawn.y : 0,
    holderId: null,
    pickupCooldown: 0
  };

  assignSideQuests(room);

  // 将玩家均匀放置到出生区 S 格子上
  const spawns = shuffle(room.level.spawns);
  room.players.forEach((p, idx) => {
    const sp = spawns[idx % spawns.length];
    const jitterX = ((idx % 3) - 1) * 6;
    const jitterY = (Math.floor(idx / 3) - 0.5) * 6;
    p.x = sp.x + jitterX;
    p.y = sp.y + jitterY;
    p.lastSafePos = { x: p.x, y: p.y };
    p.vx = 0;
    p.vy = 0;
    p.inputX = 0;
    p.inputY = 0;
    p.facingAngle = -Math.PI / 2;
    p.hp = PLAYER_MAX_HP;
    p.downed = false;
    p.bleedoutTimer = 0;
    p.reviveProgress = 0;
    p.shootCooldown = 0;
    p.carryingCoreId = null;
    p.pushCooldown = 0;
    p.knockbackTimer = 0;
    p.freezeTimer = 0;
    p.turboTimer = 0;
    p.portalCooldown = 0;
    p.jumpAirTimer = 0;
    p.jumpCooldown = 0;
    p.jumpVx = 0;
    p.jumpVy = 0;
    p.respawnTimer = 0;
    p.invulnTimer = 0;
    p.escaped = false;
    p.escapeOrder = 0;
    p.inSmoke = false;
    p.roundScore = 0;
    p.heldItem = null;
    p.disguiseActive = false;
    p.hasCrown = false;
    p.emote = null;
    p.emoteTimer = 0;
    p.chatText = null;
    p.chatTimer = 0;
    p.roundStats = { pushes: 0, coins: 0, scansJoined: 0, deaths: 0, itemsUsed: 0, kills: 0, heldPlateUnlock: false };
    if (p.ai) {
      p.ai.rethinkTimer = 0;
      p.ai.path = [];
    }
  });

  emitPerPlayerState(room, 'roundIntro');
}

function beginPlaying(room) {
  room.state = 'PLAYING';
  room.stateTimer = ROUND_PLAY_TIME;
  room.levelElapsed = 0;
  const unlockHint = room.level.unlockMode === 'CORES'
    ? `齐心清怪并将 ${room.level.coresRequired} 颗能源核(E)运入中央充电桩开门！`
    : '齐心清怪、踩住 A+B 维持 2 秒解锁大门！';
  addRoomBanner(
    room,
    `第 ${room.level.number}/${room.level.totalRounds} 关《${room.level.name}》开始！${unlockHint}`,
    'info',
    4500
  );
  emitPerPlayerState(room, 'phaseChange');
}

/**
 * 辅助：给玩家加减本关分数，并确保玩家当前总分 (bankedScore + roundScore) 最低扣至 0 分
 */
function adjustRoundScore(player, delta) {
  player.roundScore += delta;
  if (player.bankedScore + player.roundScore < 0) {
    player.roundScore = -player.bankedScore;
  }
}

/**
 * 实时检查并更新玩家在关卡进行中可完成的秘密副任务
 */
function updateLiveSideQuest(room, player) {
  const q = player.sideQuest;
  if (!q || q.completed) return;

  if (q.id === 'PUSH_TWICE') {
    q.progress = Math.min(q.target, player.roundStats.pushes);
    if (q.progress >= q.target) q.completed = true;
  } else if (q.id === 'COLLECT_COINS') {
    q.progress = Math.min(q.target, player.roundStats.coins);
    if (q.progress >= q.target) q.completed = true;
  } else if (q.id === 'JOIN_SCAN') {
    q.progress = Math.min(q.target, player.roundStats.scansJoined);
    if (q.progress >= q.target) q.completed = true;
  } else if (q.id === 'NO_DEATH') {
    q.progress = player.roundStats.deaths === 0 ? (player.escaped ? 1 : 0) : 0;
    if (player.escaped && player.roundStats.deaths === 0) {
      q.completed = true;
    }
  } else if (q.id === 'USE_ITEM') {
    q.progress = Math.min(q.target, player.roundStats.itemsUsed);
    if (q.progress >= q.target) q.completed = true;
  } else if (q.id === 'KILL_BOTS') {
    q.progress = Math.min(q.target, player.roundStats.kills);
    if (q.progress >= q.target) q.completed = true;
  } else if (q.id === 'HOLD_PLATE') {
    q.progress = player.roundStats.heldPlateUnlock ? 1 : 0;
    if (player.roundStats.heldPlateUnlock) q.completed = true;
  }

  if (q.completed && !q.rewarded) {
    q.rewarded = true;
    adjustRoundScore(player, q.reward);
    if (room) {
      pushEvent(room, {
        type: 'floatText',
        x: player.x,
        y: player.y - 24,
        text: `副任务达成 +${q.reward}`,
        color: '#fde047',
        targetPlayerId: player.id,
        sound: 'quest'
      });
    }
  }
}

/**
 * 小局结束结算 (ROUND_RESULT)
 * 判定压轴/无伤副任务 + 强制共生惩罚（过关人数 < Math.ceil(总人数/2) 则全员本关得分清零）
 */
function finishRound(room) {
  room.state = 'ROUND_RESULT';
  room.stateTimer = ROUND_RESULT_TIME;

  const totalPlayers = room.players.length;
  const requiredEscapes = Math.ceil(totalPlayers / 2);
  const escapedPlayers = room.players.filter(p => p.escaped);
  const escapedCount = escapedPlayers.length;
  const wipedOut = escapedCount < requiredEscapes;

  // 先结算本关结束时才能揭晓的副任务（LAST_GOAL / NO_DEATH）
  for (const p of room.players) {
    // 清理王冠持有展示
    p.hasCrown = false;
    const q = p.sideQuest;
    if (q && !q.completed) {
      if (q.id === 'LAST_GOAL') {
        if (escapedCount >= 2 && p.escaped && p.escapeOrder === escapedCount) {
          q.progress = 1;
          q.completed = true;
        }
      } else if (q.id === 'NO_DEATH') {
        if (p.escaped && p.roundStats.deaths === 0) {
          q.progress = 1;
          q.completed = true;
        }
      }
    }
    if (q && q.completed && !q.rewarded) {
      q.rewarded = true;
      adjustRoundScore(p, q.reward);
    }
  }

  const playerResults = [];
  for (const p of room.players) {
    const rawEarned = p.roundScore;
    if (wipedOut) {
      // 强制共生惩罚：本关所有玩家本关得分清零（含金币与副任务分）
      p.roundScore = 0;
    } else {
      p.bankedScore = Math.max(0, p.bankedScore + p.roundScore);
    }
    playerResults.push({
      id: p.id,
      name: p.name,
      avatarColor: p.avatarColor,
      escaped: p.escaped,
      rawEarned,
      finalRoundDelta: wipedOut ? 0 : rawEarned,
      totalScore: p.bankedScore
    });
  }

  room.lastRoundSummary = {
    levelNumber: room.level.number,
    totalRounds: room.level.totalRounds,
    levelName: room.level.name,
    escapedCount,
    requiredEscapes,
    totalPlayers,
    wipedOut,
    players: playerResults
  };

  emitPerPlayerState(room, 'roundResult');
}

/**
 * 第 3 关结束后进入终局秘密认亲投票 (DEDUCTION_VOTE)
 */
function beginDeductionVote(room) {
  room.state = 'DEDUCTION_VOTE';
  room.stateTimer = DEDUCTION_VOTE_TIME;

  for (const p of room.players) {
    p.vote = {
      submitted: false,
      isLoneWolf: false,
      selectedIds: []
    };
    if (p.ai) {
      p.ai.voteDelay = 1.2 + Math.random() * 2.2;
    }
  }

  emitPerPlayerState(room, 'deductionStart');
}

/**
 * 为 AI 机器人生成终局模拟认亲投票
 */
function submitAIVote(room, bot) {
  if (bot.vote.submitted) return;
  const others = room.players.filter(p => p.id !== bot.id);
  const realTeammates = others.filter(p => p.teamId === bot.teamId);

  // AI 有 55% 概率准确推理出队友/独狼，45% 概率产生误判，让终局“奥斯卡影帝”更有悬念
  if (Math.random() < 0.55) {
    if (realTeammates.length === 0) {
      bot.vote = { submitted: true, isLoneWolf: true, selectedIds: [] };
    } else {
      bot.vote = {
        submitted: true,
        isLoneWolf: false,
        selectedIds: realTeammates.map(t => t.id)
      };
    }
  } else {
    if (Math.random() < 0.25) {
      bot.vote = { submitted: true, isLoneWolf: true, selectedIds: [] };
    } else {
      const shuffled = shuffle(others);
      const pickCount = Math.max(1, Math.min(others.length - 1, realTeammates.length || 1));
      bot.vote = {
        submitted: true,
        isLoneWolf: false,
        selectedIds: shuffled.slice(0, pickCount).map(t => t.id)
      };
    }
  }
}

/**
 * 终局结算 (FINAL_RESULT)：公开真实阵营、投票连线、认亲+40奖励、阵营人均分夺冠与四大称号
 */
function finishMatch(room) {
  room.state = 'FINAL_RESULT';
  room.stateTimer = 0;

  // 1. 判定每位玩家认亲投票是否完全正确 (+40 分) 并统计“被他人猜中阵营次数”
  for (const p of room.players) {
    p.stats.guessedRightByOthers = 0;
  }

  for (const voter of room.players) {
    const actualTeammateIds = room.players
      .filter(other => other.id !== voter.id && other.teamId === voter.teamId)
      .map(other => other.id)
      .sort();

    let isExactMatch = false;
    if (voter.vote.submitted) {
      if (actualTeammateIds.length === 0) {
        // 真实独狼：必须勾选“我是独狼”且不勾选任何人
        isExactMatch = voter.vote.isLoneWolf === true && voter.vote.selectedIds.length === 0;
      } else if (!voter.vote.isLoneWolf) {
        const picked = Array.from(new Set(voter.vote.selectedIds)).sort();
        if (picked.length === actualTeammateIds.length) {
          isExactMatch = picked.every((id, i) => id === actualTeammateIds[i]);
        }
      }
    }

    voter.voteCorrect = isExactMatch;
    voter.voteBonus = isExactMatch ? 40 : 0;

    // 统计 voter 对其他每位玩家的敌友判断是否准确
    if (voter.vote.submitted) {
      for (const target of room.players) {
        if (target.id === voter.id) continue;
        const actuallySame = voter.teamId === target.teamId;
        const guessedSame = !voter.vote.isLoneWolf && voter.vote.selectedIds.includes(target.id);
        if (actuallySame === guessedSame) {
          target.stats.guessedRightByOthers++;
        }
      }
    }
  }

  // 2. 计算阵营总分与阵营人均分 Math.round((阵营总分 / 阵营人数) * 10) / 10
  const teamBuckets = new Map();
  for (const p of room.players) {
    const finalPersonalScore = p.bankedScore + p.voteBonus;
    if (!teamBuckets.has(p.teamId)) {
      const meta = TEAMS[p.teamId];
      teamBuckets.set(p.teamId, {
        teamId: p.teamId,
        name: meta.name,
        shortName: meta.shortName,
        color: meta.color,
        memberCount: 0,
        totalScore: 0,
        avgScore: 0,
        isWinner: false
      });
    }
    const bucket = teamBuckets.get(p.teamId);
    bucket.memberCount++;
    bucket.totalScore += finalPersonalScore;
  }

  let maxAvg = -Infinity;
  const teamRankings = [];
  for (const bucket of teamBuckets.values()) {
    bucket.avgScore = Math.round((bucket.totalScore / bucket.memberCount) * 10) / 10;
    if (bucket.avgScore > maxAvg) {
      maxAvg = bucket.avgScore;
    }
    teamRankings.push(bucket);
  }
  teamRankings.sort((a, b) => b.avgScore - a.avgScore || b.totalScore - a.totalScore);
  for (const bucket of teamRankings) {
    if (bucket.avgScore === maxAvg) {
      bucket.isWinner = true;
    }
  }

  // 3. 评选四大趣味称号
  const pickTop = (comparator) => {
    const sorted = room.players.slice().sort(comparator);
    return sorted[0];
  };

  const bestMole = pickTop((a, b) =>
    b.stats.pushedTeammates - a.stats.pushedTeammates || b.stats.totalPushes - a.stats.totalPushes
  );
  const oscarActor = pickTop((a, b) =>
    a.stats.guessedRightByOthers - b.stats.guessedRightByOthers ||
    (b.bankedScore + b.voteBonus) - (a.bankedScore + a.voteBonus)
  );
  const trapLover = pickTop((a, b) => b.stats.deaths - a.stats.deaths);
  const coinHarvester = pickTop((a, b) => b.stats.coinsCollected - a.stats.coinsCollected);

  const awards = [
    {
      id: 'BEST_MOLE',
      title: '最佳卧底',
      icon: '🗡️',
      playerId: bestMole.id,
      playerName: bestMole.name,
      avatarColor: bestMole.avatarColor,
      detail: bestMole.stats.pushedTeammates > 0
        ? `痛击真队友 ${bestMole.stats.pushedTeammates} 次`
        : `全场推搡 ${bestMole.stats.totalPushes} 次（零误伤队友）`
    },
    {
      id: 'OSCAR_ACTOR',
      title: '奥斯卡影帝',
      icon: '🎭',
      playerId: oscarActor.id,
      playerName: oscarActor.name,
      avatarColor: oscarActor.avatarColor,
      detail: `仅被 ${oscarActor.stats.guessedRightByOthers} 人看穿真实身份`
    },
    {
      id: 'TRAP_MASTER',
      title: '专业碰瓷',
      icon: '🕳️',
      playerId: trapLover.id,
      playerName: trapLover.name,
      avatarColor: trapLover.avatarColor,
      detail: `掉坑/踩刺 ${trapLover.stats.deaths} 次`
    },
    {
      id: 'COIN_KING',
      title: '金币收割机',
      icon: '💰',
      playerId: coinHarvester.id,
      playerName: coinHarvester.name,
      avatarColor: coinHarvester.avatarColor,
      detail: `狂揽普通金币 ${coinHarvester.stats.coinsCollected} 枚`
    }
  ];

  // 4. 组装完整终局公开报告（仅在 FINAL_RESULT 阶段公开全员真实阵营与投票连线）
  const publicPlayers = room.players.map(p => ({
    id: p.id,
    name: p.name,
    isAI: p.isAI,
    avatarColor: p.avatarColor,
    teamId: p.teamId,
    teamName: TEAMS[p.teamId].name,
    teamColor: TEAMS[p.teamId].color,
    gameScore: p.bankedScore,
    voteBonus: p.voteBonus,
    finalScore: p.bankedScore + p.voteBonus,
    voteCorrect: p.voteCorrect,
    vote: {
      submitted: p.vote.submitted,
      isLoneWolf: p.vote.isLoneWolf,
      selectedIds: p.vote.selectedIds
    },
    stats: p.stats
  })).sort((a, b) => b.finalScore - a.finalScore);

  room.finalSummary = {
    teamRankings,
    players: publicPlayers,
    awards
  };

  io.to(room.code).emit('finalResult', {
    roomCode: room.code,
    hostId: room.hostId,
    soloDebugMode: room.soloDebugMode,
    summary: room.finalSummary
  });
}

// ======================== 物理、机关与 AI 20Hz 主循环 ========================

/**
 * 圆-矩形墙壁平滑碰撞解算（包围格 3x3 检测）
 */
function resolveWallCollisions(player, level, gateOpen = true) {
  const r = PLAYER_RADIUS;
  const centerCol = Math.floor(player.x / TILE_SIZE);
  const centerRow = Math.floor(player.y / TILE_SIZE);

  for (let row = centerRow - 1; row <= centerRow + 1; row++) {
    if (row < 0 || row >= GRID_ROWS) continue;
    for (let col = centerCol - 1; col <= centerCol + 1; col++) {
      if (col < 0 || col >= GRID_COLS) continue;
      if (level.grid[row][col] !== '#') continue;

      const rx = col * TILE_SIZE;
      const ry = row * TILE_SIZE;
      const closestX = clamp(player.x, rx, rx + TILE_SIZE);
      const closestY = clamp(player.y, ry, ry + TILE_SIZE);
      const dx = player.x - closestX;
      const dy = player.y - closestY;
      const distSq = dx * dx + dy * dy;

      if (distSq < r * r) {
        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const overlap = r - dist;
          player.x += (dx / dist) * overlap;
          player.y += (dy / dist) * overlap;
        } else {
          const leftPen = player.x - rx;
          const rightPen = rx + TILE_SIZE - player.x;
          const topPen = player.y - ry;
          const bottomPen = ry + TILE_SIZE - player.y;
          const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);
          if (minPen === leftPen) player.x = rx - r;
          else if (minPen === rightPen) player.x = rx + TILE_SIZE + r;
          else if (minPen === topPen) player.y = ry - r;
          else player.y = ry + TILE_SIZE + r;
        }
      }
    }
  }

  // 第 3 关激光安全门关闭时阻挡穿过
  if (!gateOpen && level.laserGate) {
    const g = level.laserGate;
    const cx = clamp(player.x, g.x, g.x + g.w);
    const cy = clamp(player.y, g.y, g.y + g.h);
    const dx = player.x - cx;
    const dy = player.y - cy;
    const d2 = dx * dx + dy * dy;
    if (d2 < r * r && d2 > 1e-6) {
      const d = Math.sqrt(d2);
      player.x += (dx / d) * (r - d);
      player.y += (dy / d) * (r - d);
    }
  }

  player.x = clamp(player.x, r, CANVAS_WIDTH - r);
  player.y = clamp(player.y, r, CANVAS_HEIGHT - r);
}

function spawnCampaignMonster(room, type, x, y) {
  const cfg = {
    SPIDER: { hp: 58, speed: 94, radius: 12 },
    ROLLER: { hp: 105, speed: 70, radius: 14 },
    TURRET: { hp: 82, speed: 0, radius: 14 }
  }[type || 'SPIDER'] || { hp: 58, speed: 94, radius: 12 };

  room.monsters.push({
    id: `cmob_${room.monsterSeq++}`,
    type: type || 'SPIDER',
    x, y,
    hp: cfg.hp,
    maxHp: cfg.hp,
    speed: cfg.speed,
    radius: cfg.radius,
    angle: Math.PI / 2,
    attackCd: 1.1 + Math.random() * 0.7,
    freezeTimer: 0,
    hitFlash: 0
  });
}

function dropPlayerCore(room, player) {
  if (!player.carryingCoreId || !room.level || !room.level.cores) return;
  const c = room.level.cores.find(x => x.id === player.carryingCoreId);
  if (c && !c.delivered) {
    c.carrierId = null;
    c.x = player.lastSafePos ? player.lastSafePos.x : player.x;
    c.y = player.lastSafePos ? player.lastSafePos.y : player.y;
  }
  player.carryingCoreId = null;
}

function damagePlayerHp(room, player, amount) {
  if (player.escaped || player.respawnTimer > 0 || player.downed || player.invulnTimer > 0 || player.jumpAirTimer > 0) return;
  player.hp = Math.max(0, player.hp - amount);
  player.invulnTimer = 0.4;
  pushEvent(room, { type: 'playerHit', x: player.x, y: player.y, sound: 'poison' });

  if (player.hp <= 0) {
    player.downed = true;
    player.bleedoutTimer = BLEEDOUT_TIME;
    player.reviveProgress = 0;
    player.knockbackTimer = 0;
    player.roundStats.deaths++;
    player.stats.deaths++;
    dropPlayerCore(room, player);
    if (player.hasCrown) {
      player.hasCrown = false;
      room.crown.holderId = null;
      room.crown.x = player.lastSafePos.x;
      room.crown.y = player.lastSafePos.y;
      room.crown.pickupCooldown = 0.9;
    }
    const nm = player.inSmoke ? '神秘队友' : player.name;
    addRoomBanner(room, `🆘 ${nm} 被机关/怪潮击倒！快贴近 1.8 秒拉起 TA (+20救援分)！`, 'warn', 4200);
    pushEvent(room, { type: 'playerFall', x: player.x, y: player.y, sound: 'fall' });
  }
}

function triggerPlayerShoot(room, player, aim) {
  if (room.state !== 'PLAYING') return;
  if (player.escaped || player.respawnTimer > 0 || player.downed || player.freezeTimer > 0) return;
  if (player.carryingCoreId) return; // 扛着能源核时无法开枪，强迫队友护送！
  if (player.shootCooldown > 0) return;

  if (typeof aim === 'number' && !Number.isNaN(aim)) {
    player.facingAngle = aim;
  }
  player.shootCooldown = SHOOT_COOLDOWN;
  const bx = player.x + Math.cos(player.facingAngle) * 16;
  const by = player.y + Math.sin(player.facingAngle) * 16;
  room.bullets.push({
    id: `cb_${room.bulletSeq++}`,
    ownerId: player.id,
    isMonster: false,
    x: bx, y: by,
    vx: Math.cos(player.facingAngle) * BULLET_SPEED,
    vy: Math.sin(player.facingAngle) * BULLET_SPEED,
    life: 0.65,
    color: '#38bdf8'
  });
  pushEvent(room, { type: 'shoot', x: bx, y: by, sound: 'shoot' });
}

/**
 * 执行玩家推搡技能
 */
function triggerPlayerPush(room, pusher) {
  if (room.state !== 'PLAYING') return;
  if (pusher.escaped || pusher.respawnTimer > 0 || pusher.freezeTimer > 0) return;
  if (pusher.pushCooldown > 0) return;

  pusher.pushCooldown = PUSH_COOLDOWN;

  pushEvent(room, {
    type: 'pushWave',
    x: pusher.x,
    y: pusher.y,
    angle: pusher.facingAngle,
    radius: PUSH_RADIUS,
    sound: 'push'
  });

  const fx = Math.cos(pusher.facingAngle);
  const fy = Math.sin(pusher.facingAngle);

  for (const victim of room.players) {
    if (victim.id === pusher.id) continue;
    if (victim.escaped || victim.respawnTimer > 0) continue;

    const dx = victim.x - pusher.x;
    const dy = victim.y - pusher.y;
    const dist = Math.hypot(dx, dy);

    // 扇形半径 65px (+被撞者边缘容差 6px 确保贴身手感顺畅)
    if (dist > PUSH_RADIUS + 6) continue;

    const angleToVictim = dist > 1e-3 ? Math.atan2(dy, dx) : pusher.facingAngle;
    const angleDiff = Math.abs(normalizeAngle(angleToVictim - pusher.facingAngle));

    // 极近距离贴身 (<18px) 放宽少许角度防穿模推空，正常按 110° (半角 55°) 判定
    const allowedHalf = dist < 18 ? (75 * Math.PI) / 180 : PUSH_HALF_ANGLE;
    if (angleDiff > allowedHalf) continue;

    // 疾风靴生效期间免疫推搡击退
    if (victim.turboTimer > 0) {
      pushEvent(room, {
        type: 'floatText',
        x: victim.x,
        y: victim.y - 22,
        text: '疾风免疫!',
        color: '#22d3ee',
        targetPlayerId: victim.id
      });
      continue;
    }

    // 混合面朝方向与连线方向计算击退单位向量
    let dirX = fx;
    let dirY = fy;
    if (dist > 1e-3) {
      dirX = (dx / dist) * 0.65 + fx * 0.35;
      dirY = (dy / dist) * 0.65 + fy * 0.35;
      const len = Math.hypot(dirX, dirY) || 1;
      dirX /= len;
      dirY /= len;
    }

    victim.knockbackTimer = KNOCKBACK_DURATION;
    victim.knockbackVx = dirX * KNOCKBACK_SPEED;
    victim.knockbackVy = dirY * KNOCKBACK_SPEED;
    dropPlayerCore(room, victim);

    // 若被撞者持有王冠，王冠立即掉落至原地（带 1.2s 拾取冷却）
    if (victim.hasCrown) {
      victim.hasCrown = false;
      room.crown.holderId = null;
      room.crown.x = victim.x;
      room.crown.y = victim.y;
      room.crown.pickupCooldown = CROWN_DROP_COOLDOWN;
      addRoomBanner(room, '👑 王冠被猛烈推搡撞落在地！', 'warn', 3200);
      pushEvent(room, {
        type: 'crownDrop',
        x: victim.x,
        y: victim.y,
        sound: 'crownDrop'
      });
    }

    // 统计推搡记录（副任务与“最佳卧底”称号）
    pusher.roundStats.pushes++;
    pusher.stats.totalPushes++;
    if (pusher.teamId === victim.teamId) {
      pusher.stats.pushedTeammates++;
    }
    updateLiveSideQuest(room, pusher);
  }
}

/**
 * 使用玩家当前持有的搅局道具（烟雾弹 M / 伪装卡 D / 冰冻雷 F / 疾风靴 R）
 */
function triggerPlayerUseItem(room, player) {
  if (room.state !== 'PLAYING') return;
  if (player.escaped || player.respawnTimer > 0 || player.freezeTimer > 0) return;
  if (!player.heldItem) return;

  const itemType = player.heldItem;
  player.heldItem = null;
  player.roundStats.itemsUsed++;
  updateLiveSideQuest(room, player);

  if (itemType === 'SMOKE') {
    room.smokes.push({
      id: `smk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      x: player.x,
      y: player.y,
      radius: SMOKE_RADIUS,
      timer: SMOKE_DURATION
    });
    pushEvent(room, {
      type: 'smokeDeploy',
      x: player.x,
      y: player.y,
      sound: 'smoke'
    });
  } else if (itemType === 'DISGUISE') {
    player.disguiseActive = true;
    // 伪装卡激活仅自己可见私密飘字，绝不广播给其他玩家！
    pushEvent(room, {
      type: 'floatText',
      x: player.x,
      y: player.y - 24,
      text: '伪装已激活(下次扫描反色)',
      color: '#c084fc',
      targetPlayerId: player.id,
      sound: 'disguise'
    });
  } else if (itemType === 'FREEZE') {
    let hitCount = 0;
    for (const victim of room.players) {
      if (victim.id === player.id || victim.escaped || victim.respawnTimer > 0) continue;
      if (Math.hypot(victim.x - player.x, victim.y - player.y) <= FREEZE_RADIUS) {
        victim.freezeTimer = FREEZE_DURATION;
        victim.knockbackTimer = 0;
        victim.jumpAirTimer = 0;
        dropPlayerCore(room, victim);
        hitCount++;
        if (victim.hasCrown) {
          victim.hasCrown = false;
          room.crown.holderId = null;
          room.crown.x = victim.x;
          room.crown.y = victim.y;
          room.crown.pickupCooldown = CROWN_DROP_COOLDOWN;
          addRoomBanner(room, '❄️ 持冠者被冰冻雷冻成冰雕，王冠掉落在地！', 'warn', 3500);
          pushEvent(room, { type: 'crownDrop', x: victim.x, y: victim.y, sound: 'crownDrop' });
        }
        pushEvent(room, {
          type: 'floatText',
          x: victim.x,
          y: victim.y - 22,
          text: '被冰冻!',
          color: '#67e8f9',
          targetPlayerId: victim.id
        });
      }
    }
    pushEvent(room, {
      type: 'freezeBlast',
      x: player.x,
      y: player.y,
      radius: FREEZE_RADIUS,
      sound: 'freeze'
    });
    if (hitCount > 0) {
      pushEvent(room, {
        type: 'floatText',
        x: player.x,
        y: player.y - 26,
        text: `冰封 ${hitCount} 人!`,
        color: '#67e8f9',
        targetPlayerId: player.id
      });
    }
  } else if (itemType === 'TURBO') {
    player.turboTimer = TURBO_DURATION;
    pushEvent(room, {
      type: 'turboStart',
      x: player.x,
      y: player.y,
      sound: 'turbo'
    });
    pushEvent(room, {
      type: 'floatText',
      x: player.x,
      y: player.y - 24,
      text: '疾风加速 4.5s!',
      color: '#fde047',
      targetPlayerId: player.id
    });
  }
}

/**
 * 简单但可靠的网格 BFS 寻路（供单人调试 AI 机器人避坑绕墙与配合机关）
 */
function findGridPath(level, spikePhase, startCol, startRow, goalCol, goalRow) {
  startCol = clamp(startCol, 0, GRID_COLS - 1);
  startRow = clamp(startRow, 0, GRID_ROWS - 1);
  goalCol = clamp(goalCol, 0, GRID_COLS - 1);
  goalRow = clamp(goalRow, 0, GRID_ROWS - 1);
  if (startCol === goalCol && startRow === goalRow) return [];

  const visited = new Uint8Array(GRID_COLS * GRID_ROWS);
  const parent = new Int16Array(GRID_COLS * GRID_ROWS).fill(-1);
  const queue = [];

  const startIdx = startRow * GRID_COLS + startCol;
  const goalIdx = goalRow * GRID_COLS + goalCol;
  visited[startIdx] = 1;
  queue.push(startIdx);

  const dirs = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1]
  ];

  let found = false;
  while (queue.length > 0) {
    const curr = queue.shift();
    if (curr === goalIdx) {
      found = true;
      break;
    }
    const cr = Math.floor(curr / GRID_COLS);
    const cc = curr % GRID_COLS;

    for (const [dc, dr] of dirs) {
      const nc = cc + dc;
      const nr = cr + dr;
      if (nc < 0 || nc >= GRID_COLS || nr < 0 || nr >= GRID_ROWS) continue;
      const nIdx = nr * GRID_COLS + nc;
      if (visited[nIdx]) continue;

      const tile = level.grid[nr][nc];
      if (tile === '#' || tile === 'P') continue;
      if (tile === 'T' && spikePhase !== 'SAFE') continue;

      // 对角线移动必须两侧正交格均无墙或深渊，防止卡墙角
      if (dc !== 0 && dr !== 0) {
        const t1 = level.grid[cr][nc];
        const t2 = level.grid[nr][cc];
        if (t1 === '#' || t1 === 'P' || t2 === '#' || t2 === 'P') continue;
      }

      visited[nIdx] = 1;
      parent[nIdx] = curr;
      queue.push(nIdx);
    }
  }

  if (!found) return [];
  const path = [];
  let cur = goalIdx;
  while (cur !== -1 && cur !== startIdx) {
    const r = Math.floor(cur / GRID_COLS);
    const c = cur % GRID_COLS;
    path.push({ x: c * TILE_SIZE + TILE_SIZE / 2, y: r * TILE_SIZE + TILE_SIZE / 2 });
    cur = parent[cur];
  }
  path.reverse();
  return path;
}

/**
 * 更新单人调试 AI 机器人的实时行动决策
 */
function updateAIBot(room, bot, botIndex) {
  if (bot.escaped || bot.respawnTimer > 0 || bot.downed) {
    bot.inputX = 0;
    bot.inputY = 0;
    return;
  }

  const level = room.level;
  const ai = bot.ai;
  ai.rethinkTimer -= DT;
  ai.emoteCooldown -= DT;

  // 遇到近处机械怪时主动用脉冲枪开火掩护队友！
  if (!bot.carryingCoreId && room.monsters.length > 0 && bot.shootCooldown <= 0) {
    let nearMob = null, md = 230;
    for (const m of room.monsters) {
      const d = Math.hypot(m.x - bot.x, m.y - bot.y);
      if (d < md) { md = d; nearMob = m; }
    }
    if (nearMob) {
      triggerPlayerShoot(room, bot, Math.atan2(nearMob.y - bot.y, nearMob.x - bot.x));
    }
  }

  // 持有道具时适时使用
  if (bot.heldItem === 'DISGUISE') {
    triggerPlayerUseItem(room, bot);
  } else if (bot.heldItem === 'SMOKE' && Math.random() < 0.015) {
    triggerPlayerUseItem(room, bot);
  } else if (bot.heldItem === 'FREEZE') {
    const nearbyEnemy = room.players.some(p =>
      p.id !== bot.id && !p.escaped && p.respawnTimer <= 0 &&
      Math.hypot(p.x - bot.x, p.y - bot.y) <= FREEZE_RADIUS - 15
    );
    if (nearbyEnemy && Math.random() < 0.15) {
      triggerPlayerUseItem(room, bot);
    }
  } else if (bot.heldItem === 'TURBO') {
    if (room.doorUnlocked || bot.hasCrown || room.airdropSpawned) {
      triggerPlayerUseItem(room, bot);
    }
  }

  // 偶发趣味表情气泡
  if (ai.emoteCooldown <= 0) {
    ai.emoteCooldown = 7 + Math.random() * 10;
    if (Math.random() < 0.4) {
      const emotes = ['1', '2', '3', '4'];
      bot.emote = emotes[Math.floor(Math.random() * emotes.length)];
      bot.emoteTimer = 2.2;
    }
  }

  // 遇到敌方持王冠或贴脸其他玩家时，小概率触发推搡（避开深渊桥防误杀团灭）
  if (bot.pushCooldown <= 0) {
    for (const other of room.players) {
      if (other.id === bot.id || other.escaped || other.respawnTimer > 0) continue;
      const d = Math.hypot(other.x - bot.x, other.y - bot.y);
      if (d <= 54) {
        const wantPush = (other.hasCrown && other.teamId !== bot.teamId) ||
          (other.teamId !== bot.teamId && room.doorUnlocked && Math.random() < 0.04);
        if (wantPush) {
          bot.facingAngle = Math.atan2(other.y - bot.y, other.x - bot.x);
          triggerPlayerPush(room, bot);
          break;
        }
      }
    }
  }

  if (ai.rethinkTimer <= 0) {
    ai.rethinkTimer = 0.45 + Math.random() * 0.25;
    let goalX = bot.x;
    let goalY = bot.y;
    let chosen = false;

    const activeHumansInScan = room.players.filter(p =>
      !p.isAI && !p.escaped && !p.downed && p.respawnTimer <= 0 && isPlayerInScanZone(p, level)
    );

    // 优先级 0.5：队友倒地求救 -> 优先冲过去 1.8s 拉起！
    if (!chosen && !bot.carryingCoreId) {
      const downedMate = room.players.find(p => p.id !== bot.id && p.downed && !p.escaped);
      if (downedMate) {
        goalX = downedMate.x;
        goalY = downedMate.y;
        chosen = true;
      }
    }

    // 优先级 0.8：第 4 关搬核模式 -> 扛核送中央充电桩，或去捡未交付核心
    if (!chosen && !room.doorUnlocked && level.unlockMode === 'CORES' && level.coreSocket) {
      if (bot.carryingCoreId) {
        goalX = level.coreSocket.x;
        goalY = level.coreSocket.y;
        chosen = true;
      } else if (room.levelElapsed > 12 || botIndex === 0) {
        const freeCore = (level.cores || []).find(c => !c.delivered && !c.carrierId);
        if (freeCore) {
          goalX = freeCore.x;
          goalY = freeCore.y;
          chosen = true;
        }
      }
    }

    // 优先级 0.9：第 3 关激光门开关 -> 若真人靠近左侧激光门，AI 主动去踩黄色开关放行！
    if (!chosen && !room.doorUnlocked && level.laserGate && botIndex === 0) {
      const lg = level.laserGate;
      const humanNearGate = room.players.some(p => !p.isAI && !p.escaped && p.x < 240 && p.y < 200);
      if (humanNearGate) {
        goalX = lg.switchX;
        goalY = lg.switchY;
        chosen = true;
      }
    }

    // 优先级 1：如果真人站在扫描圈等待队友触发扫描，立即过去配合踩圈
    if (!chosen && room.scanCooldown <= 0 && activeHumansInScan.length > 0 && room.scanOccupancy < level.scanRequired) {
      const st = level.scanTiles[botIndex % level.scanTiles.length];
      goalX = st.x;
      goalY = st.y;
      chosen = true;
    }

    // 优先级 2：大门尚未解锁时，真人先踩踏板立即配合；否则开局 20 秒后再主动去踩 A/B，避免 AI 过早速通
    if (!chosen && !room.doorUnlocked && level.plateA.length > 0 && level.plateB.length > 0) {
      const pA = level.plateA[0];
      const pB = level.plateB[0];
      const humanOnA = room.players.some(p => !p.isAI && !p.escaped && Math.hypot(p.x - pA.x, p.y - pA.y) < 34);
      const humanOnB = room.players.some(p => !p.isAI && !p.escaped && Math.hypot(p.x - pB.x, p.y - pB.y) < 34);
      const someoneelseOnA = room.players.some(p => p.id !== bot.id && !p.escaped && Math.hypot(p.x - pA.x, p.y - pA.y) < 34);
      const someoneelseOnB = room.players.some(p => p.id !== bot.id && !p.escaped && Math.hypot(p.x - pB.x, p.y - pB.y) < 34);

      if ((humanOnA || (someoneelseOnA && room.levelElapsed > 18.0)) && !someoneelseOnB) {
        goalX = pB.x;
        goalY = pB.y;
        chosen = true;
      } else if ((humanOnB || (someoneelseOnB && room.levelElapsed > 18.0)) && !someoneelseOnA) {
        goalX = pA.x;
        goalY = pA.y;
        chosen = true;
      } else if (room.levelElapsed > 22.0) {
        // 中盘 22 秒后两个 AI 分别认领 A 和 B 踏板，既保留前 22 秒博弈空间，又保证能稳步推进
        const targetPlate = botIndex % 2 === 0 ? pA : pB;
        goalX = targetPlate.x;
        goalY = targetPlate.y;
        chosen = true;
      }
    }

    // 优先级 3：王冠在地上时去抢王冠
    if (!chosen && room.crown.spawned && !room.crown.holderId && room.crown.pickupCooldown <= 0) {
      goalX = room.crown.x;
      goalY = room.crown.y;
      chosen = true;
    }

    // 优先级 3.5：中场黄金宝箱(+25分)优先抢夺
    if (!chosen && (!room.doorUnlocked || room.stateTimer > 22)) {
      const chest = level.coins.find(c => !c.collected && c.isChest);
      if (chest) {
        goalX = chest.x;
        goalY = chest.y;
        chosen = true;
      }
    }

    // 优先级 4：拾取己方水晶、附近道具或普通金币
    if (!chosen) {
      const myCrystal = level.crystals.find(c => !c.collected && c.teamId === bot.teamId);
      if (myCrystal && (!room.doorUnlocked || room.stateTimer > 22)) {
        goalX = myCrystal.x;
        goalY = myCrystal.y;
        chosen = true;
      }
    }

    if (!chosen && !bot.heldItem && (!room.doorUnlocked || room.stateTimer > 28)) {
      const availItem = level.items.find(it => !it.collected && Math.hypot(it.x - bot.x, it.y - bot.y) < 220);
      if (availItem) {
        goalX = availItem.x;
        goalY = availItem.y;
        chosen = true;
      }
    }

    if (!chosen && (!room.doorUnlocked || room.stateTimer > 24)) {
      let nearest = null;
      let bestDist = Infinity;
      for (const c of level.coins) {
        if (c.collected) continue;
        const d = Math.hypot(c.x - bot.x, c.y - bot.y);
        if (d < bestDist) {
          bestDist = d;
          nearest = c;
        }
      }
      if (nearest && bestDist < 280) {
        goalX = nearest.x;
        goalY = nearest.y;
        chosen = true;
      }
    }

    // 优先级 5：大门已解锁则冲向终点大门过关
    if (!chosen && room.doorUnlocked && level.goals.length > 0) {
      const g = level.goals[botIndex % level.goals.length];
      goalX = g.x;
      goalY = g.y;
      chosen = true;
    }

    const sCol = Math.floor(bot.x / TILE_SIZE);
    const sRow = Math.floor(bot.y / TILE_SIZE);
    const gCol = Math.floor(goalX / TILE_SIZE);
    const gRow = Math.floor(goalY / TILE_SIZE);
    ai.path = findGridPath(level, room.spikePhase, sCol, sRow, gCol, gRow);
    ai.targetX = goalX;
    ai.targetY = goalY;
  }

  // 沿着寻路节点移动
  let waypointX = ai.targetX;
  let waypointY = ai.targetY;
  while (ai.path.length > 0) {
    const wp = ai.path[0];
    if (Math.hypot(wp.x - bot.x, wp.y - bot.y) < 12) {
      ai.path.shift();
    } else {
      waypointX = wp.x;
      waypointY = wp.y;
      break;
    }
  }

  // 若下一步正前方格子是预警/激活尖刺，则紧急刹停等待安全
  const nextCol = clamp(Math.floor(waypointX / TILE_SIZE), 0, GRID_COLS - 1);
  const nextRow = clamp(Math.floor(waypointY / TILE_SIZE), 0, GRID_ROWS - 1);
  if (level.grid[nextRow][nextCol] === 'T' && room.spikePhase !== 'SAFE') {
    bot.inputX = 0;
    bot.inputY = 0;
    return;
  }

  const dx = waypointX - bot.x;
  const dy = waypointY - bot.y;
  const dist = Math.hypot(dx, dy);
  if (dist > 4) {
    bot.inputX = dx / dist;
    bot.inputY = dy / dist;
  } else {
    bot.inputX = 0;
    bot.inputY = 0;
  }
}

function isPlayerOnTiles(player, tiles, tolerance = 22) {
  for (const t of tiles) {
    if (Math.abs(player.x - t.x) <= tolerance && Math.abs(player.y - t.y) <= tolerance) {
      return true;
    }
  }
  return false;
}

function isPlayerInScanZone(player, level) {
  const col = Math.floor(player.x / TILE_SIZE);
  const row = Math.floor(player.y / TILE_SIZE);
  if (row < 0 || row >= GRID_ROWS || col < 0 || col >= GRID_COLS) return false;
  return level.grid[row][col] === 'Z';
}

/**
 * 房间 PLAYING 阶段单步物理与规则模拟 (dt = 0.05s)
 */
function stepPlayingRoom(room) {
  const level = room.level;
  room.levelElapsed += DT;
  room.stateTimer -= DT;

  // 1. 定时尖刺周期状态
  const spikeInfo = getSpikeState(room.levelElapsed);
  room.spikePhase = spikeInfo.phase;

  // 2. 王冠关开局 10 秒刷新高分王冠
  if (room.crown.existsOnMap && !room.crown.spawned && room.levelElapsed >= CROWN_SPAWN_DELAY) {
    room.crown.spawned = true;
    room.crown.x = level.crownSpawn.x;
    room.crown.y = level.crownSpawn.y;
    addRoomBanner(room, '👑 高分王冠已在中央刷新！携带冲进终点门额外 +50 分！', 'gold', 4500);
    pushEvent(room, { type: 'crownSpawn', x: room.crown.x, y: room.crown.y, sound: 'crownSpawn' });
  }
  if (room.crown.pickupCooldown > 0) {
    room.crown.pickupCooldown = Math.max(0, room.crown.pickupCooldown - DT);
  }

  // 2.5 中场空投：第 25 秒全图随机投放 2 个黄金宝箱(+25分) + 2 个强力搅局道具
  if (!room.airdropSpawned && room.levelElapsed >= AIRDROP_TIME && level.safeFloors && level.safeFloors.length >= 4) {
    room.airdropSpawned = true;
    const candidates = shuffle(level.safeFloors).filter(tile => {
      const tooCloseToPlayer = room.players.some(p => !p.escaped && Math.hypot(p.x - tile.x, p.y - tile.y) < 38);
      const hasCoin = level.coins.some(c => !c.collected && c.col === tile.col && c.row === tile.row);
      const hasItem = level.items.some(it => !it.collected && it.col === tile.col && it.row === tile.row);
      return !tooCloseToPlayer && !hasCoin && !hasItem;
    });
    const chosenSpots = (candidates.length >= 4 ? candidates : shuffle(level.safeFloors)).slice(0, 4);
    const dropFXSpots = [];
    const dropItemPool = ['FREEZE', 'TURBO', 'SMOKE', 'DISGUISE'];

    chosenSpots.forEach((spot, idx) => {
      if (idx < 2) {
        level.coins.push({
          id: `airdrop_chest_${Date.now()}_${idx}`,
          col: spot.col,
          row: spot.row,
          x: spot.x,
          y: spot.y,
          value: 25,
          isChest: true,
          collected: false
        });
      } else {
        const randType = dropItemPool[Math.floor(Math.random() * dropItemPool.length)];
        level.items.push({
          id: `airdrop_item_${Date.now()}_${idx}`,
          type: randType,
          col: spot.col,
          row: spot.row,
          x: spot.x,
          y: spot.y,
          collected: false
        });
      }
      dropFXSpots.push({ x: spot.x, y: spot.y });
    });

    addRoomBanner(room, '🎁 中场空投降临！2个黄金宝箱(+25分)与强力道具已投放全场！', 'gold', 5200);
    pushEvent(room, { type: 'airdrop', x: 400, y: 280, spots: dropFXSpots, sound: 'airdrop' });
  }

  // 3. 更新烟雾弹计时
  for (let i = room.smokes.length - 1; i >= 0; i--) {
    room.smokes[i].timer -= DT;
    if (room.smokes[i].timer <= 0) {
      room.smokes.splice(i, 1);
    }
  }

  // 4. 更新 AI 决策
  let aiIndex = 0;
  for (const p of room.players) {
    if (p.isAI) {
      updateAIBot(room, p, aiIndex++);
    }
  }

  // 5. 更新每位玩家计时器与位移（分 2 子步防高速击退/弹射穿墙）
  let someoneOnLaserSwitch = false;
  for (const p of room.players) {
    if (p.pushCooldown > 0) p.pushCooldown = Math.max(0, p.pushCooldown - DT);
    if (p.shootCooldown > 0) p.shootCooldown = Math.max(0, p.shootCooldown - DT);
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - DT);
    if (p.freezeTimer > 0) p.freezeTimer = Math.max(0, p.freezeTimer - DT);
    if (p.turboTimer > 0) p.turboTimer = Math.max(0, p.turboTimer - DT);
    if (p.portalCooldown > 0) p.portalCooldown = Math.max(0, p.portalCooldown - DT);
    if (p.jumpCooldown > 0) p.jumpCooldown = Math.max(0, p.jumpCooldown - DT);
    if (p.emoteTimer > 0) {
      p.emoteTimer -= DT;
      if (p.emoteTimer <= 0) p.emote = null;
    }
    if (p.chatTimer > 0) {
      p.chatTimer -= DT;
      if (p.chatTimer <= 0) p.chatText = null;
    }

    if (p.escaped) continue;

    // 倒地 SOS 救援状态（队友贴近 1.8s 立刻拉起并奖励 +20 救援分！）
    if (p.downed) {
      p.vx = 0;
      p.vy = 0;
      const rescuer = room.players.find(other =>
        other.id !== p.id && !other.escaped && !other.downed && other.respawnTimer <= 0 &&
        Math.hypot(other.x - p.x, other.y - p.y) <= 46
      );
      if (rescuer) {
        p.reviveProgress += DT;
        if (p.reviveProgress >= REVIVE_TIME) {
          p.downed = false;
          p.hp = 72;
          p.invulnTimer = 1.8;
          p.reviveProgress = 0;
          adjustRoundScore(rescuer, 20);
          const rn = rescuer.inSmoke ? '神秘队友' : rescuer.name;
          addRoomBanner(room, `💖 ${rn} 冒死拉起了 ${p.name}！(+20 救援分)`, 'success', 3400);
          pushEvent(room, { type: 'floatText', x: rescuer.x, y: rescuer.y - 22, text: '+20 英雄救援!', color: '#4ade80', targetPlayerId: rescuer.id, sound: 'quest' });
        }
      } else {
        p.reviveProgress = Math.max(0, p.reviveProgress - DT * 0.5);
        p.bleedoutTimer -= DT;
        if (p.bleedoutTimer <= 0) {
          p.downed = false;
          p.hp = PLAYER_MAX_HP;
          adjustRoundScore(p, -15);
          const sp = level.spawns[Math.floor(Math.random() * level.spawns.length)];
          p.x = sp.x; p.y = sp.y;
          p.invulnTimer = INVULN_DURATION;
          pushEvent(room, { type: 'floatText', x: p.x, y: p.y - 18, text: '超时重生 -15', color: '#f87171', targetPlayerId: p.id });
        }
      }
      continue;
    }

    // 死亡重生倒计时
    if (p.respawnTimer > 0) {
      p.respawnTimer -= DT;
      if (p.respawnTimer <= 0) {
        const sp = level.spawns[Math.floor(Math.random() * level.spawns.length)];
        p.x = sp.x + (Math.random() - 0.5) * 16;
        p.y = sp.y + (Math.random() - 0.5) * 16;
        p.lastSafePos = { x: p.x, y: p.y };
        p.hp = PLAYER_MAX_HP;
        p.invulnTimer = INVULN_DURATION;
        p.knockbackTimer = 0;
        p.freezeTimer = 0;
        p.jumpAirTimer = 0;
      }
      continue;
    }

    let moveVx = 0;
    let moveVy = 0;

    if (p.knockbackTimer > 1e-6) {
      p.knockbackTimer -= DT;
      if (p.knockbackTimer < 1e-6) p.knockbackTimer = 0;
      moveVx = p.knockbackVx;
      moveVy = p.knockbackVy;
    } else if (p.jumpAirTimer > 1e-6) {
      p.jumpAirTimer -= DT;
      if (p.jumpAirTimer < 1e-6) p.jumpAirTimer = 0;
      moveVx = p.jumpVx;
      moveVy = p.jumpVy;
    } else if (p.freezeTimer > 0) {
      moveVx = 0;
      moveVy = 0;
    } else {
      let ix = p.inputX;
      let iy = p.inputY;
      const mag = Math.hypot(ix, iy);
      if (mag > 1e-3) {
        if (mag > 1) {
          ix /= mag;
          iy /= mag;
        }
        p.facingAngle = Math.atan2(iy, ix);
        let speed = BASE_SPEED;
        if (p.hasCrown) speed *= CROWN_SPEED_MULT;
        if (p.carryingCoreId) speed *= CARRY_SPEED_MULT;
        if (p.turboTimer > 0) speed *= TURBO_SPEED_MULT;
        moveVx = ix * speed;
        moveVy = iy * speed;
      }
    }

    p.vx = moveVx;
    p.vy = moveVy;

    const subSteps = 2;
    const subDt = DT / subSteps;
    for (let s = 0; s < subSteps; s++) {
      p.x += moveVx * subDt;
      p.y += moveVy * subDt;
      resolveWallCollisions(p, level, room.gateOpen);
    }

    // 同步扛着的能源核心位置
    if (p.carryingCoreId && level.cores) {
      const c = level.cores.find(x => x.id === p.carryingCoreId);
      if (c && !c.delivered) {
        c.x = p.x;
        c.y = p.y - 18;
      }
    }

    if (level.laserGate) {
      const lg = level.laserGate;
      if (Math.hypot(p.x - lg.switchX, p.y - lg.switchY) <= lg.switchRadius + 10) {
        someoneOnLaserSwitch = true;
      }
    }
  }

  // 5.2 第 3 关激光安全门开关（松手突然关门电飞激光内玩家！）
  if (level.laserGate) {
    const wasOpen = room.gateOpen;
    room.gateOpen = someoneOnLaserSwitch;
    if (wasOpen && !room.gateOpen) {
      const lg = level.laserGate;
      for (const p of room.players) {
        if (p.escaped || p.downed || p.respawnTimer > 0) continue;
        if (p.x >= lg.x - 8 && p.x <= lg.x + lg.w + 8 && p.y >= lg.y && p.y <= lg.y + lg.h) {
          damagePlayerHp(room, p, 30);
          p.x = p.x < lg.x + lg.w / 2 ? lg.x - PLAYER_RADIUS - 4 : lg.x + lg.w + PLAYER_RADIUS + 4;
        }
      }
    }
  }

  // 5.5 更新往复轨道玩具电锯 + 机械怪潮 + 脉冲弹道！
  const standingNow = room.players.filter(p => !p.escaped && !p.downed && p.respawnTimer <= 0);

  for (let i = 0; i < room.saws.length; i++) {
    const s = room.saws[i];
    const tr = level.sawTracks[i];
    if (!tr) continue;
    const len = Math.hypot(tr.x2 - tr.x1, tr.y2 - tr.y1) || 1;
    s.t += (DT * tr.speed) / len;
    const w = 0.5 - 0.5 * Math.cos(s.t * Math.PI);
    s.x = tr.x1 + (tr.x2 - tr.x1) * w;
    s.y = tr.y1 + (tr.y2 - tr.y1) * w;
    s.angle += DT * 14;
    for (const p of standingNow) {
      if (p.jumpAirTimer > 0) continue;
      const d = Math.hypot(p.x - s.x, p.y - s.y);
      if (d <= PLAYER_RADIUS + 15) {
        damagePlayerHp(room, p, 28);
        p.knockbackTimer = 0.2;
        p.knockbackVx = ((p.x - s.x) / (d || 1)) * 320;
        p.knockbackVy = ((p.y - s.y) / (d || 1)) * 320;
      }
    }
  }

  // 机械怪温和补刷
  room.monsterSpawnTimer -= DT;
  if (room.monsterSpawnTimer <= 0 && level.monsterSpawns && level.monsterSpawns.length > 0) {
    room.monsterSpawnTimer = 11.0;
    if (room.monsters.length < level.maxMonsters) {
      const sp = level.monsterSpawns[Math.floor(Math.random() * level.monsterSpawns.length)];
      spawnCampaignMonster(room, sp.type, sp.x, sp.y);
    }
  }

  for (const m of room.monsters) {
    if (m.hitFlash > 0) m.hitFlash = Math.max(0, m.hitFlash - DT);
    if (m.attackCd > 0) m.attackCd = Math.max(0, m.attackCd - DT);
    if (m.freezeTimer > 0) { m.freezeTimer = Math.max(0, m.freezeTimer - DT); continue; }

    let target = null, bestD = Infinity;
    for (const p of standingNow) {
      const d = Math.hypot(p.x - m.x, p.y - m.y);
      if (d < bestD) { bestD = d; target = p; }
    }
    if (!target) continue;
    const ang = Math.atan2(target.y - m.y, target.x - m.x);
    m.angle = ang;

    if (m.type === 'TURRET') {
      if (bestD < 290 && m.attackCd <= 0) {
        m.attackCd = 2.3;
        room.bullets.push({
          id: `mb_${room.bulletSeq++}`,
          ownerId: m.id,
          isMonster: true,
          x: m.x + Math.cos(ang) * 14,
          y: m.y + Math.sin(ang) * 14,
          vx: Math.cos(ang) * 235,
          vy: Math.sin(ang) * 235,
          life: 1.4,
          color: '#fb923c'
        });
      }
    } else {
      const nextX = m.x + Math.cos(ang) * m.speed * DT;
      const nextY = m.y + Math.sin(ang) * m.speed * DT;
      const nc = clamp(Math.floor(nextX / TILE_SIZE), 0, GRID_COLS - 1);
      const nr = clamp(Math.floor(nextY / TILE_SIZE), 0, GRID_ROWS - 1);
      if (level.grid[nr][nc] !== '#' && level.grid[nr][nc] !== 'P') {
        m.x = nextX;
        m.y = nextY;
      }
      if (bestD <= m.radius + PLAYER_RADIUS + 2 && m.attackCd <= 0) {
        m.attackCd = 1.05;
        damagePlayerHp(room, target, m.type === 'ROLLER' ? 28 : 18);
      }
    }
  }

  for (let i = room.bullets.length - 1; i >= 0; i--) {
    const b = room.bullets[i];
    b.life -= DT;
    b.x += b.vx * DT;
    b.y += b.vy * DT;
    const bc = Math.floor(b.x / TILE_SIZE), br = Math.floor(b.y / TILE_SIZE);
    if (b.life <= 0 || br < 0 || br >= GRID_ROWS || bc < 0 || bc >= GRID_COLS || level.grid[br][bc] === '#') {
      room.bullets.splice(i, 1);
      continue;
    }
    let hit = false;
    if (!b.isMonster) {
      for (let j = room.monsters.length - 1; j >= 0; j--) {
        const m = room.monsters[j];
        if (Math.hypot(b.x - m.x, b.y - m.y) <= m.radius + 7) {
          m.hp -= BULLET_DMG;
          m.hitFlash = 0.14;
          hit = true;
          if (m.hp <= 0) {
            room.monsters.splice(j, 1);
            const shooter = room.players.find(p => p.id === b.ownerId);
            if (shooter) {
              adjustRoundScore(shooter, 15);
              shooter.roundStats.kills++;
              updateLiveSideQuest(room, shooter);
              pushEvent(room, { type: 'floatText', x: m.x, y: m.y - 12, text: '+15 拆毁!', color: '#fde047', targetPlayerId: shooter.id, sound: 'coin' });
            }
          }
          break;
        }
      }
    } else {
      for (const p of standingNow) {
        if (Math.hypot(b.x - p.x, b.y - p.y) <= PLAYER_RADIUS + 6) {
          damagePlayerHp(room, p, 20);
          hit = true;
          break;
        }
      }
    }
    if (hit) room.bullets.splice(i, 1);
  }

  // 6. 玩家之间轻微弹性挤开（不硬卡死，随后再次做墙壁约束防挤入墙内）
  const activePlayers = room.players.filter(p => !p.escaped && p.respawnTimer <= 0);
  const minDist = PLAYER_RADIUS * 2;
  for (let i = 0; i < activePlayers.length; i++) {
    for (let j = i + 1; j < activePlayers.length; j++) {
      const a = activePlayers[i];
      const b = activePlayers[j];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let dist = Math.hypot(dx, dy);
      if (dist < minDist) {
        if (dist < 1e-3) {
          dx = 1;
          dy = 0;
          dist = 1;
        }
        const push = (minDist - dist) * 0.35;
        const nx = dx / dist;
        const ny = dy / dist;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
        resolveWallCollisions(a, level);
        resolveWallCollisions(b, level);
      }
    }
  }

  // 7. 烟雾覆盖状态判定（先更新烟雾状态，确保后续播报遵守匿名规则）
  for (const p of room.players) {
    if (p.escaped || p.respawnTimer > 0) {
      p.inSmoke = false;
      continue;
    }
    p.inSmoke = room.smokes.some(s => Math.hypot(p.x - s.x, p.y - s.y) <= s.radius);
  }

  // 7.5 互动地形机关：双向时空传送门 (O) 与 弹射蹦床 (J)
  if (level.portals && level.portals.length >= 2) {
    for (const p of activePlayers) {
      if (p.portalCooldown > 0 || p.jumpAirTimer > 0) continue;
      for (let i = 0; i < level.portals.length; i++) {
        const portal = level.portals[i];
        if (Math.hypot(p.x - portal.x, p.y - portal.y) <= 20) {
          const dest = level.portals[(i + 1) % level.portals.length];
          const fromX = p.x;
          const fromY = p.y;
          p.x = dest.x;
          p.y = dest.y;
          p.portalCooldown = PORTAL_COOLDOWN;
          p.knockbackTimer = 0;
          pushEvent(room, {
            type: 'portalWarp',
            fromX,
            fromY,
            x: dest.x,
            y: dest.y,
            sound: 'portal'
          });
          break;
        }
      }
    }
  }

  if (level.jumpPads && level.jumpPads.length > 0) {
    for (const p of activePlayers) {
      if (p.jumpCooldown > 0 || p.jumpAirTimer > 0 || p.freezeTimer > 0) continue;
      for (const pad of level.jumpPads) {
        if (Math.hypot(p.x - pad.x, p.y - pad.y) <= 20) {
          const hasMove = Math.hypot(p.inputX, p.inputY) > 0.12;
          const launchAngle = hasMove ? Math.atan2(p.inputY, p.inputX) : p.facingAngle;
          p.facingAngle = launchAngle;
          p.jumpAirTimer = JUMP_DURATION;
          p.jumpCooldown = JUMP_COOLDOWN;
          p.jumpVx = Math.cos(launchAngle) * JUMP_SPEED;
          p.jumpVy = Math.sin(launchAngle) * JUMP_SPEED;
          p.knockbackTimer = 0;
          pushEvent(room, {
            type: 'jumpLaunch',
            x: pad.x,
            y: pad.y,
            angle: launchAngle,
            sound: 'jump'
          });
          break;
        }
      }
    }
  }

  // 8. 陷阱判定：深渊 P 与激活态定时尖刺 T（蹦床腾空期间安全飞跃）
  for (const p of activePlayers) {
    if (p.jumpAirTimer > 0) continue;
    const col = clamp(Math.floor(p.x / TILE_SIZE), 0, GRID_COLS - 1);
    const row = clamp(Math.floor(p.y / TILE_SIZE), 0, GRID_ROWS - 1);
    const tile = level.grid[row][col];

    const isPit = tile === 'P';
    const isActiveSpike = tile === 'T' && room.spikePhase === 'ACTIVE';

    if (!isPit && tile !== 'T') {
      // 记录玩家安全落脚点（供王冠弹回）
      p.lastSafePos = { x: p.x, y: p.y };
    }

    if ((isPit || isActiveSpike) && p.invulnTimer <= 0) {
      adjustRoundScore(p, -15);
      p.stats.deaths++;
      p.roundStats.deaths++;
      p.respawnTimer = RESPAWN_DELAY;
      p.knockbackTimer = 0;
      p.freezeTimer = 0;
      dropPlayerCore(room, p);

      // 若持有王冠，王冠弹回其掉落前的安全点
      if (p.hasCrown) {
        p.hasCrown = false;
        room.crown.holderId = null;
        room.crown.x = p.lastSafePos.x;
        room.crown.y = p.lastSafePos.y;
        room.crown.pickupCooldown = 0.8;
        addRoomBanner(room, '👑 持冠者坠入险境，王冠弹回了岸边！', 'warn', 3500);
      }

      pushEvent(room, {
        type: 'playerFall',
        x: p.x,
        y: p.y,
        reason: isPit ? 'pit' : 'spike',
        sound: 'fall'
      });
      pushEvent(room, {
        type: 'floatText',
        x: p.x,
        y: p.y - 20,
        text: '-15',
        color: '#f87171',
        targetPlayerId: p.id
      });
    }
  }

  // 9. 拾取物检测（普通金币 C、暗标水晶 1/2/3、搅局道具、高分王冠 K、第4关能源核 E）
  const aliveNow = room.players.filter(p => !p.escaped && !p.downed && p.respawnTimer <= 0);
  const pickupDist = PLAYER_RADIUS + 12;

  for (const p of aliveNow) {
    // 普通金币 C (+10 分) 与 空投黄金宝箱 (+25 分)
    for (const coin of level.coins) {
      if (coin.collected) continue;
      if (Math.hypot(p.x - coin.x, p.y - coin.y) <= pickupDist) {
        coin.collected = true;
        const pts = coin.value || 10;
        adjustRoundScore(p, pts);
        p.stats.coinsCollected++;
        p.roundStats.coins++;
        pushEvent(room, {
          type: 'floatText',
          x: coin.x,
          y: coin.y - 12,
          text: coin.isChest ? `+${pts} 黄金宝箱!` : `+${pts}`,
          color: coin.isChest ? '#fbbf24' : '#facc15',
          targetPlayerId: p.id,
          sound: coin.isChest ? 'quest' : 'coin'
        });
        updateLiveSideQuest(room, p);
      }
    }

    // 暗标水晶（己方 +30 分，误食敌方 -10 分，严格私密反馈不向他人泄密！）
    for (const crystal of level.crystals) {
      if (crystal.collected) continue;
      if (Math.hypot(p.x - crystal.x, p.y - crystal.y) <= pickupDist) {
        crystal.collected = true;
        if (crystal.teamId === p.teamId) {
          adjustRoundScore(p, 30);
          pushEvent(room, {
            type: 'floatText',
            x: crystal.x,
            y: crystal.y - 14,
            text: '+30 己方水晶!',
            color: '#fbbf24',
            targetPlayerId: p.id,
            sound: 'coin'
          });
        } else {
          adjustRoundScore(p, -10);
          pushEvent(room, {
            type: 'floatText',
            x: crystal.x,
            y: crystal.y - 14,
            text: '-10 误食毒水晶!',
            color: '#ef4444',
            targetPlayerId: p.id,
            sound: 'poison'
          });
        }
      }
    }

    // 搅局道具（烟雾弹 M / 伪装卡 D，每人限持 1 个）
    if (!p.heldItem) {
      for (const item of level.items) {
        if (item.collected) continue;
        if (Math.hypot(p.x - item.x, p.y - item.y) <= pickupDist) {
          item.collected = true;
          p.heldItem = item.type;
          const meta = ITEM_TYPES[item.type];
          pushEvent(room, {
            type: 'floatText',
            x: item.x,
            y: item.y - 14,
            text: `获得 ${meta.name}`,
            color: '#38bdf8',
            targetPlayerId: p.id,
            sound: 'item'
          });
          break;
        }
      }
    }

    // 高分王冠 K
    if (room.crown.spawned && !room.crown.holderId && room.crown.pickupCooldown <= 0) {
      if (Math.hypot(p.x - room.crown.x, p.y - room.crown.y) <= pickupDist + 3) {
        p.hasCrown = true;
        room.crown.holderId = p.id;
        const publicName = p.inSmoke ? '神秘人' : p.name;
        addRoomBanner(room, `👑 ${publicName} 夺取了王冠！（移速-20%，进门+50分）`, 'gold', 3800);
        pushEvent(room, { type: 'crownPickup', x: p.x, y: p.y, sound: 'crownSpawn' });
      }
    }

    // 第 4 关能源核心 (E)：路过自动扛起，运至中央充电桩交付解锁大门！
    if (level.cores && level.cores.length > 0) {
      if (!p.carryingCoreId) {
        for (const core of level.cores) {
          if (core.delivered || core.carrierId) continue;
          if (Math.hypot(p.x - core.x, p.y - core.y) <= pickupDist + 4) {
            core.carrierId = p.id;
            p.carryingCoreId = core.id;
            pushEvent(room, { type: 'floatText', x: p.x, y: p.y - 20, text: '扛起能源核(无法开枪)!', color: '#38bdf8', targetPlayerId: p.id, sound: 'item' });
            break;
          }
        }
      } else if (level.coreSocket) {
        const sk = level.coreSocket;
        if (Math.hypot(p.x - sk.x, p.y - sk.y) <= sk.radius + 14) {
          const core = level.cores.find(x => x.id === p.carryingCoreId);
          if (core && !core.delivered) {
            core.delivered = true;
            core.carrierId = null;
            p.carryingCoreId = null;
            room.coresDelivered++;
            adjustRoundScore(p, 25);
            p.roundStats.heldPlateUnlock = true;
            updateLiveSideQuest(room, p);
            pushEvent(room, { type: 'floatText', x: sk.x, y: sk.y - 20, text: '+25 核心交付!', color: '#4ade80', targetPlayerId: p.id, sound: 'quest' });
            if (room.coresDelivered >= level.coresRequired && !room.doorUnlocked) {
              room.doorUnlocked = true;
              addRoomBanner(room, '🔋 2 颗能源核心充能完毕！顶部逃生大门已永久开启！', 'success', 5000);
              pushEvent(room, { type: 'doorUnlock', x: 400, y: 60, sound: 'doorUnlock' });
            } else {
              addRoomBanner(room, `🔋 ${p.inSmoke ? '神秘队友' : p.name} 交付了能源核 (${room.coresDelivered}/${level.coresRequired})！`, 'info', 3500);
            }
          }
        }
      }
    }
  }

  // 持冠者位置同步到 crown 对象
  if (room.crown.holderId) {
    const holder = room.players.find(p => p.id === room.crown.holderId);
    if (holder && !holder.escaped && holder.respawnTimer <= 0) {
      room.crown.x = holder.x;
      room.crown.y = holder.y;
    }
  }

  // 10. 大门解锁判定（常规关：A+B 双人联动踏板维持 2.0s；第 4 关：搬运能源核模式）
  if (!room.doorUnlocked && level.unlockMode !== 'CORES') {
    const onA = aliveNow.filter(p => isPlayerOnTiles(p, level.plateA, 23));
    const onB = aliveNow.filter(p => isPlayerOnTiles(p, level.plateB, 23));
    room.plateAActive = onA.length > 0;
    room.plateBActive = onB.length > 0;

    // 确保是至少 2 名不同玩家分别踩在 A 和 B 上
    let distinctPair = false;
    for (const pa of onA) {
      for (const pb of onB) {
        if (pa.id !== pb.id) {
          distinctPair = true;
          break;
        }
      }
      if (distinctPair) break;
    }

    if (distinctPair) {
      room.doorProgress = Math.min(DOOR_HOLD_REQUIRED, room.doorProgress + DT);
      if (room.doorProgress >= DOOR_HOLD_REQUIRED) {
        room.doorUnlocked = true;
        // 为开门瞬间正踩在 A 或 B 踏板上的玩家结算“模范开门人”副任务
        const unlockHolders = new Set([...onA, ...onB]);
        for (const holder of unlockHolders) {
          holder.roundStats.heldPlateUnlock = true;
          updateLiveSideQuest(room, holder);
        }
        addRoomBanner(room, '🚪 终点大门已永久解锁！快冲向顶部大门过关！', 'success', 5000);
        pushEvent(room, { type: 'doorUnlock', x: 400, y: 60, sound: 'doorUnlock' });
      }
    } else if (room.doorProgress > 0) {
      // 松开踏板后进度缓慢回退，增加双人配合的博弈张力
      room.doorProgress = Math.max(0, room.doorProgress - DT * 0.4);
    }
  } else {
    room.plateAActive = true;
    room.plateBActive = true;
  }

  // 11. 同心扫描圈 (Z 区域)
  if (room.scanCooldown > 0) {
    room.scanCooldown = Math.max(0, room.scanCooldown - DT);
    room.scanProgress = 0;
    room.scanOccupancy = aliveNow.filter(p => isPlayerInScanZone(p, level)).length;
  } else {
    const inZone = aliveNow.filter(p => isPlayerInScanZone(p, level));
    room.scanOccupancy = inZone.length;

    if (inZone.length >= level.scanRequired) {
      room.scanProgress += DT;
      if (room.scanProgress >= SCAN_HOLD_REQUIRED) {
        room.scanProgress = 0;
        room.scanCooldown = SCAN_COOLDOWN_TIME;

        // 计算有效阵营（若激活伪装卡则临时取反为另一存在阵营，并自动消耗伪装卡）
        const effectiveTeams = [];
        for (const p of inZone) {
          let eff = p.teamId;
          if (p.disguiseActive) {
            eff = (p.teamId % room.activeTeamCount) + 1;
            p.disguiseActive = false;
            pushEvent(room, {
              type: 'floatText',
              x: p.x,
              y: p.y - 24,
              text: '伪装卡生效并消耗!',
              color: '#c084fc',
              targetPlayerId: p.id
            });
          }
          effectiveTeams.push(eff);
          p.roundStats.scansJoined++;
          updateLiveSideQuest(room, p);
        }

        const allSame = effectiveTeams.every(t => t === effectiveTeams[0]);
        if (allSame) {
          addRoomBanner(room, '【扫描结果：圈内全员为同一阵营！】', 'scanSame', 6000);
        } else {
          addRoomBanner(room, '【扫描结果：圈内包含不同阵营！】', 'scanDiff', 6000);
        }
        pushEvent(room, {
          type: 'scanComplete',
          x: level.scanBounds ? level.scanBounds.cx : 400,
          y: level.scanBounds ? level.scanBounds.cy : 280,
          allSame,
          sound: 'scan'
        });
      }
    } else {
      room.scanProgress = Math.max(0, room.scanProgress - DT * 1.5);
    }
  }

  // 12. 终点大门 G 过关检测
  if (room.doorUnlocked) {
    for (const p of aliveNow) {
      if (isPlayerOnTiles(p, level.goals, 21)) {
        p.escaped = true;
        p.escapeOrder = ++room.escapeSeq;
        adjustRoundScore(p, 20);

        let floatMsg = '+20 安全过关!';
        if (p.hasCrown) {
          adjustRoundScore(p, 50);
          floatMsg = '+70 携冠过关!';
          addRoomBanner(room, `👑 ${p.name} 携带高分王冠冲进终点大门！(+50分)`, 'gold', 4500);
        }
        updateLiveSideQuest(room, p);

        pushEvent(room, {
          type: 'playerEscape',
          x: p.x,
          y: p.y,
          sound: 'doorUnlock'
        });
        pushEvent(room, {
          type: 'floatText',
          x: p.x,
          y: p.y - 16,
          text: floatMsg,
          color: '#4ade80',
          targetPlayerId: p.id
        });
      }
    }
  }

  // 13. 检查关卡结束条件：全员过关 或 75秒倒计时结束
  const allEscaped = room.players.every(p => p.escaped);
  if (allEscaped || room.stateTimer <= 0) {
    finishRound(room);
    room.pendingEvents = [];
    return;
  }

  // 14. 向每位在线客户端发送严格裁剪后的 20Hz 状态快照
  emitPlayingSnapshot(room);
  room.pendingEvents = [];
}

// ======================== 防泄密状态裁剪（Per-Socket Projection） ========================

/**
 * 构建大厅公开状态（不含任何阵营机密）
 */
function broadcastLobbyState(room) {
  const check = validateTeamConfig(room.players.length, room.teamConfig);
  const payload = {
    roomCode: room.code,
    state: room.state,
    hostId: room.hostId,
    soloDebugMode: room.soloDebugMode,
    matchRounds: room.matchRounds,
    autoTeamBalance: room.autoTeamBalance,
    teamConfig: room.teamConfig,
    patternPreview: formatPatternText(room.teamConfig.filter(n => n > 0)),
    canStart: check.valid,
    validationMessage: check.valid ? '阵容合法，随时可以发车！' : check.reason,
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      isAI: p.isAI,
      connected: p.connected,
      avatarColor: p.avatarColor,
      isHost: p.id === room.hostId
    }))
  };
  io.to(room.code).emit('lobbyState', payload);
}

/**
 * 构建静态地图与按接收者裁剪的数据（用于 ROUND_INTRO / ROUND_RESULT / DEDUCTION_VOTE / 重连同步）
 */
function buildPerPlayerPhasePayload(room, viewer) {
  const myTeam = TEAMS[viewer.teamId];
  const base = {
    roomCode: room.code,
    state: room.state,
    hostId: room.hostId,
    selfId: viewer.id,
    stateTimer: Math.max(0, Number(room.stateTimer.toFixed(1))),
    // 严格防泄密：仅告知本人阵营与公屏无色人数格局，绝不告知己方阵营人数或其他人的 teamId
    myTeam: {
      id: myTeam.id,
      name: myTeam.name,
      shortName: myTeam.shortName,
      color: myTeam.color
    },
    patternText: room.patternText,
    teamPattern: room.teamPattern,
    myScore: viewer.bankedScore + viewer.roundScore,
    mySideQuest: viewer.sideQuest,
    levelMeta: room.level ? {
      index: room.level.index,
      theme: room.level.theme,
      number: room.level.number,
      totalRounds: room.level.totalRounds,
      name: room.level.name,
      subtitle: room.level.subtitle,
      unlockMode: room.level.unlockMode,
      coresRequired: room.level.coresRequired,
      coreSocket: room.level.coreSocket,
      laserGate: room.level.laserGate,
      sawTracks: room.level.sawTracks,
      scanRequired: room.level.scanRequired,
      grid: room.level.grid,
      scanBounds: room.level.scanBounds
    } : null
  };

  if (room.state === 'ROUND_RESULT') {
    base.roundSummary = room.lastRoundSummary;
  }

  if (room.state === 'DEDUCTION_VOTE') {
    base.candidates = room.players
      .filter(p => p.id !== viewer.id)
      .map(p => ({
        id: p.id,
        name: p.name,
        avatarColor: p.avatarColor,
        score: p.bankedScore
      }));
    base.myVote = viewer.vote;
    base.submittedCount = room.players.filter(p => p.vote.submitted).length;
    base.totalPlayers = room.players.length;
  }

  return base;
}

function emitPerPlayerState(room, eventName) {
  for (const p of room.players) {
    if (p.isAI || !p.connected || !p.socketId) continue;
    const sock = io.sockets.sockets.get(p.socketId);
    if (!sock) continue;
    sock.emit(eventName, buildPerPlayerPhasePayload(room, p));
  }
}

/**
 * 20Hz PLAYING 状态快照按 Socket 单独裁剪下发
 * - 绝不包含其他玩家的 teamId、sideQuest、heldItem、disguiseActive、score
 * - 暗标水晶绝不包含 teamId，仅包含 isMyTeamCrystal 布尔标记
 * - 烟雾半径内玩家强制裁剪 displayName=''、avatarColor='#475569'、emote=null
 */
function emitPlayingSnapshot(room) {
  const level = room.level;
  const activeBanner = room.banner && room.banner.expiresAt > Date.now()
    ? { id: room.banner.id, text: room.banner.text, style: room.banner.style }
    : null;

  const escapedCount = room.players.filter(p => p.escaped).length;
  const requiredEscapes = Math.ceil(room.players.length / 2);

  // 预构造公共非机密部分（仅发送尚未拾取的物品，大幅瘦身 20Hz 网络流量）
  const publicCoins = level.coins
    .filter(c => !c.collected)
    .map(c => ({ id: c.id, x: c.x, y: c.y, value: c.value || 10, isChest: Boolean(c.isChest), collected: false }));
  const publicItems = level.items
    .filter(it => !it.collected)
    .map(it => ({ id: it.id, type: it.type, x: it.x, y: it.y, collected: false }));
  const publicSmokes = room.smokes.map(s => ({
    id: s.id,
    x: Math.round(s.x),
    y: Math.round(s.y),
    radius: s.radius,
    timer: Number(s.timer.toFixed(2))
  }));

  for (const viewer of room.players) {
    if (viewer.isAI || !viewer.connected || !viewer.socketId) continue;
    const sock = io.sockets.sockets.get(viewer.socketId);
    if (!sock) continue;

    // 针对 viewer 裁剪每个玩家的可见外观与状态（绝不含 teamId！）
    const projectedPlayers = room.players.map(p => {
      const maskedBySmoke = p.inSmoke;
      return {
        id: p.id,
        isSelf: p.id === viewer.id,
        displayName: maskedBySmoke ? '' : p.name,
        avatarColor: maskedBySmoke ? '#475569' : p.avatarColor,
        x: Math.round(p.x * 10) / 10,
        y: Math.round(p.y * 10) / 10,
        vx: Math.round(p.vx),
        vy: Math.round(p.vy),
        facingAngle: Number(p.facingAngle.toFixed(2)),
        inSmoke: maskedBySmoke,
        escaped: p.escaped,
        respawning: p.respawnTimer > 0,
        respawnLeft: p.respawnTimer > 0 ? Number(p.respawnTimer.toFixed(1)) : 0,
        invuln: p.invulnTimer > 0,
        knockback: p.knockbackTimer > 0,
        frozen: p.freezeTimer > 0,
        turbo: p.turboTimer > 0,
        jumping: p.jumpAirTimer > 0,
        hp: Math.round(p.hp),
        downed: p.downed,
        bleedoutLeft: p.downed ? Number(p.bleedoutTimer.toFixed(1)) : 0,
        revivePct: p.downed ? Number((p.reviveProgress / REVIVE_TIME).toFixed(2)) : 0,
        carryingCore: Boolean(p.carryingCoreId),
        hasCrown: maskedBySmoke ? false : p.hasCrown,
        emote: maskedBySmoke ? null : p.emote,
        chatText: maskedBySmoke ? null : p.chatText,
        chatTone: p.chatTone
      };
    });

    // 针对 viewer 裁剪暗标水晶（仅未拾取且只发布尔值 isMyTeamCrystal，绝不含 crystal.teamId！）
    const projectedCrystals = level.crystals
      .filter(c => !c.collected)
      .map(c => ({
        id: c.id,
        x: c.x,
        y: c.y,
        collected: false,
        isMyTeamCrystal: c.teamId === viewer.teamId
      }));

    // 仅下发公共事件或目标指向 viewer 本人的私密事件（如吃毒水晶飘字）
    const projectedEvents = room.pendingEvents.filter(
      e => !e.targetPlayerId || e.targetPlayerId === viewer.id
    );

    const myTeam = TEAMS[viewer.teamId];
    const snapshotPayload = {
      t: Date.now(),
      state: room.state,
      timeLeft: Math.max(0, Number(room.stateTimer.toFixed(1))),
      levelNumber: level.number,
      totalRounds: level.totalRounds,
      levelTheme: level.theme,
      levelName: level.name,
      airdropSpawned: room.airdropSpawned,
      airdropCountdown: room.airdropSpawned ? 0 : Math.max(0, Number((AIRDROP_TIME - room.levelElapsed).toFixed(1))),
      escapedCount,
      requiredEscapes,
      totalPlayers: room.players.length,
      doorUnlocked: room.doorUnlocked,
      unlockMode: level.unlockMode,
      coresDelivered: room.coresDelivered,
      coresRequired: level.coresRequired,
      gateOpen: room.gateOpen,
      doorProgress: level.unlockMode === 'CORES'
        ? Number((room.coresDelivered / Math.max(1, level.coresRequired)).toFixed(2))
        : Number((room.doorProgress / DOOR_HOLD_REQUIRED).toFixed(2)),
      plateAActive: room.plateAActive,
      plateBActive: room.plateBActive,
      scanProgress: Number((room.scanProgress / SCAN_HOLD_REQUIRED).toFixed(2)),
      scanCooldown: Number(room.scanCooldown.toFixed(1)),
      scanOccupancy: room.scanOccupancy,
      scanRequired: level.scanRequired,
      spikePhase: room.spikePhase,
      crown: {
        existsOnMap: room.crown.existsOnMap,
        spawned: room.crown.spawned,
        onGround: room.crown.spawned && !room.crown.holderId,
        x: Math.round(room.crown.x),
        y: Math.round(room.crown.y),
        cooldown: room.crown.pickupCooldown > 0
      },
      self: {
        id: viewer.id,
        score: viewer.bankedScore + viewer.roundScore,
        roundScore: viewer.roundScore,
        myTeam: {
          id: myTeam.id,
          name: myTeam.name,
          shortName: myTeam.shortName,
          color: myTeam.color
        },
        patternText: room.patternText,
        heldItem: viewer.heldItem,
        disguiseActive: viewer.disguiseActive,
        pushCooldown: Number(viewer.pushCooldown.toFixed(2)),
        pushCooldownMax: PUSH_COOLDOWN,
        sideQuest: viewer.sideQuest
      },
      players: projectedPlayers,
      coins: publicCoins,
      crystals: projectedCrystals,
      items: publicItems,
      smokes: publicSmokes,
      cores: (level.cores || []).filter(c => !c.delivered).map(c => ({ id: c.id, x: Math.round(c.x), y: Math.round(c.y), carrierId: c.carrierId })),
      monsters: room.monsters.map(m => ({ id: m.id, type: m.type, x: Math.round(m.x), y: Math.round(m.y), hp: Math.round(m.hp), maxHp: m.maxHp, angle: Number(m.angle.toFixed(2)), hit: m.hitFlash > 0 })),
      bullets: room.bullets.map(b => ({ x: Math.round(b.x), y: Math.round(b.y), color: b.color, isMonster: b.isMonster })),
      saws: room.saws.map(s => ({ id: s.id, x: Math.round(s.x), y: Math.round(s.y), angle: Number(s.angle.toFixed(2)) })),
      banner: activeBanner,
      events: projectedEvents
    };

    // 无瞬时事件时走 volatile，防止弱网抖动导致旧位置帧堆积雪崩；有事件时可靠必达
    if (projectedEvents.length === 0) {
      sock.volatile.emit('gameState', snapshotPayload);
    } else {
      sock.emit('gameState', snapshotPayload);
    }
  }
}

// ======================== 全局 20Hz 房间状态机定时器 ========================

setInterval(() => {
  for (const room of rooms.values()) {
    if (room.state === 'ROUND_INTRO') {
      room.stateTimer -= DT;
      if (room.stateTimer <= 0) {
        beginPlaying(room);
      }
    } else if (room.state === 'PLAYING') {
      stepPlayingRoom(room);
    } else if (room.state === 'ROUND_RESULT') {
      room.stateTimer -= DT;
      if (room.stateTimer <= 0) {
        if (room.levelIndex < room.levelSeq.length - 1) {
          beginRoundIntro(room, room.levelIndex + 1);
        } else {
          beginDeductionVote(room);
        }
      }
    } else if (room.state === 'DEDUCTION_VOTE') {
      room.stateTimer -= DT;
      // 处理 AI 自动投票
      let newlyVoted = false;
      for (const p of room.players) {
        if (p.isAI && !p.vote.submitted) {
          p.ai.voteDelay -= DT;
          if (p.ai.voteDelay <= 0) {
            submitAIVote(room, p);
            newlyVoted = true;
          }
        }
      }
      if (newlyVoted) {
        emitPerPlayerState(room, 'voteProgress');
      }
      const allVoted = room.players.every(p => p.vote.submitted);
      if (allVoted || room.stateTimer <= 0) {
        finishMatch(room);
      }
    }
  }
}, 1000 / TICK_RATE);

// ======================== Socket.IO 事件处理 ========================

function attachSocketToPlayer(socket, room, player) {
  if (player.disconnectTimer) {
    clearTimeout(player.disconnectTimer);
    player.disconnectTimer = null;
  }
  if (player.socketId && player.socketId !== socket.id) {
    socketIndex.delete(player.socketId);
  }
  player.socketId = socket.id;
  player.connected = true;
  socketIndex.set(socket.id, { roomCode: room.code, playerId: player.id });
  socket.join(room.code);
}

function detachPlayerFromRoom(room, player) {
  if (player.disconnectTimer) {
    clearTimeout(player.disconnectTimer);
    player.disconnectTimer = null;
  }
  if (player.hasCrown && !player.escaped && room.crown.holderId === player.id) {
    player.hasCrown = false;
    room.crown.holderId = null;
    room.crown.x = player.lastSafePos ? player.lastSafePos.x : player.x;
    room.crown.y = player.lastSafePos ? player.lastSafePos.y : player.y;
  }
  const idx = room.players.findIndex(p => p.id === player.id);
  if (idx !== -1) {
    room.players.splice(idx, 1);
  }
  // 检查房间内是否还有在线或保留中的真人玩家
  const remainingHumans = room.players.filter(p => !p.isAI);
  if (remainingHumans.length === 0) {
    rooms.delete(room.code);
    return;
  }
  if (room.hostId === player.id) {
    const nextHost = remainingHumans.find(p => p.connected) || remainingHumans[0];
    room.hostId = nextHost.id;
  }
  if (room.state === 'LOBBY') {
    syncRoomTeamConfig(room);
    broadcastLobbyState(room);
  }
}

io.on('connection', (socket) => {
  /**
   * 创建房间（支持普通房间默认无 AI，以及“单人调试快捷开房”自动补齐 2 个 AI）
   */
  socket.on('createRoom', (payload = {}, ack) => {
    const name = String(payload.name || '').trim() || '神秘队友';
    const soloDebug = Boolean(payload.soloDebug);
    const { room, player } = createRoom(name, payload.sessionToken, soloDebug);
    attachSocketToPlayer(socket, room, player);

    if (typeof ack === 'function') {
      ack({
        ok: true,
        roomCode: room.code,
        playerId: player.id,
        sessionToken: player.sessionToken,
        soloDebugMode: room.soloDebugMode
      });
    }
    broadcastLobbyState(room);
  });

  /**
   * 加入房间 或 断线重连（支持 sessionToken 或 30 秒内相同昵称重连）
   */
  socket.on('joinRoom', (payload = {}, ack) => {
    const code = String(payload.roomCode || '').trim().toUpperCase();
    const name = String(payload.name || '').trim() || '神秘队友';
    const token = payload.sessionToken ? String(payload.sessionToken) : '';

    const room = rooms.get(code);
    if (!room) {
      if (typeof ack === 'function') ack({ ok: false, error: '房间不存在或已解散，请检查 6 位房间号' });
      return;
    }

    // 1. 尝试通过 sessionToken 或处于断线保留期内的同名玩家重连
    let existing = room.players.find(p => !p.isAI && token && p.sessionToken === token);
    if (!existing) {
      existing = room.players.find(p => !p.isAI && !p.connected && p.name === name);
    }

    if (existing) {
      if (name && room.state === 'LOBBY') {
        existing.name = name.slice(0, 12);
      }
      attachSocketToPlayer(socket, room, existing);
      if (typeof ack === 'function') {
        ack({
          ok: true,
          reconnected: true,
          roomCode: room.code,
          playerId: existing.id,
          sessionToken: existing.sessionToken,
          state: room.state
        });
      }

      if (room.state === 'LOBBY') {
        broadcastLobbyState(room);
      } else if (room.state === 'FINAL_RESULT' && room.finalSummary) {
        socket.emit('finalResult', {
          roomCode: room.code,
          hostId: room.hostId,
          soloDebugMode: room.soloDebugMode,
          summary: room.finalSummary
        });
      } else {
        // 同步当前关卡地图与阶段状态
        socket.emit('reconnectSync', buildPerPlayerPhasePayload(room, existing));
      }
      return;
    }

    // 2. 新玩家加入（仅限 LOBBY 阶段且未满 8 人）
    if (room.state !== 'LOBBY') {
      if (typeof ack === 'function') ack({ ok: false, error: '该房间游戏已经开始，暂时无法中途加入' });
      return;
    }

    // 如果之前开启了单人调试补齐了 AI 且已满 8 人，优先腾出 1 个 AI 空位给真人
    if (room.players.length >= 8) {
      const botIdx = room.players.findIndex(p => p.isAI);
      if (botIdx !== -1) {
        room.players.splice(botIdx, 1);
      } else {
        if (typeof ack === 'function') ack({ ok: false, error: '房间已满员（最多 8 人）' });
        return;
      }
    }

    // 避免重名加后缀区分
    let finalName = name.slice(0, 12);
    if (room.players.some(p => p.name === finalName)) {
      finalName = `${finalName.slice(0, 9)}#${room.playerSeq}`;
    }

    const newPlayer = createPlayer({
      id: `p_${room.playerSeq++}`,
      name: finalName,
      sessionToken: token || randomToken(),
      socketId: socket.id,
      avatarColor: pickUnusedAvatarColor(room),
      isAI: false
    });
    room.players.push(newPlayer);
    attachSocketToPlayer(socket, room, newPlayer);
    syncRoomTeamConfig(room);

    if (typeof ack === 'function') {
      ack({
        ok: true,
        reconnected: false,
        roomCode: room.code,
        playerId: newPlayer.id,
        sessionToken: newPlayer.sessionToken,
        state: room.state
      });
    }
    broadcastLobbyState(room);
  });

  /**
   * 房主切换本局总关数模式（5 关完整派对 / 3 关快速局）
   */
  socket.on('updateMatchRounds', (payload = {}, ack) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.hostId !== info.playerId || room.state !== 'LOBBY') return;

    const rounds = Number(payload.rounds) === 3 ? 3 : 5;
    room.matchRounds = rounds;
    room.levelSeq = getLevelSequence(rounds);
    broadcastLobbyState(room);
    if (typeof ack === 'function') ack({ ok: true, matchRounds: room.matchRounds });
  });

  /**
   * 房主切换大厅“单人调试补齐 AI 机器人”开关
   */
  socket.on('toggleSoloBots', (payload = {}, ack) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.hostId !== info.playerId || room.state !== 'LOBBY') return;

    setSoloDebugBots(room, Boolean(payload.enabled));
    broadcastLobbyState(room);
    if (typeof ack === 'function') ack({ ok: true, soloDebugMode: room.soloDebugMode });
  });

  /**
   * 房主自定义阵营人数配比或切换自动平衡
   */
  socket.on('updateTeamConfig', (payload = {}, ack) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.hostId !== info.playerId || room.state !== 'LOBBY') return;

    if (payload.autoBalance) {
      room.autoTeamBalance = true;
      room.teamConfig = getDefaultTeamConfig(room.players.length);
    } else if (Array.isArray(payload.teamConfig)) {
      room.autoTeamBalance = false;
      room.teamConfig = payload.teamConfig.map(n => Math.max(0, Math.floor(Number(n) || 0))).slice(0, 3);
    }
    broadcastLobbyState(room);
    const check = validateTeamConfig(room.players.length, room.teamConfig);
    if (typeof ack === 'function') ack({ ok: check.valid, reason: check.reason });
  });

  /**
   * 房主点击开始游戏
   */
  socket.on('startGame', (_payload, ack) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room) return;
    if (room.hostId !== info.playerId) {
      if (typeof ack === 'function') ack({ ok: false, error: '只有房主可以开始游戏' });
      return;
    }
    if (room.state !== 'LOBBY' && room.state !== 'FINAL_RESULT') {
      if (typeof ack === 'function') ack({ ok: false, error: '当前阶段不可重复开始' });
      return;
    }
    const res = startNewMatch(room);
    if (typeof ack === 'function') ack(res);
  });

  /**
   * 玩家实时移动输入 (dx, dy 范围 -1 ~ 1)
   */
  socket.on('playerInput', (payload = {}) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.state !== 'PLAYING') return;
    const player = room.players.find(p => p.id === info.playerId);
    if (!player || player.isAI) return;

    const dx = Number(payload.dx) || 0;
    const dy = Number(payload.dy) || 0;
    player.inputX = clamp(dx, -1, 1);
    player.inputY = clamp(dy, -1, 1);
  });

  /**
   * 玩家动作：推搡(push)、使用道具(useItem)、快捷表情(emote)
   */
  socket.on('playerAction', (payload = {}) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.state !== 'PLAYING') return;
    const player = room.players.find(p => p.id === info.playerId);
    if (!player || player.isAI) return;

    if (payload.type === 'push') {
      triggerPlayerPush(room, player);
    } else if (payload.type === 'shoot') {
      triggerPlayerShoot(room, player, payload.aim);
    } else if (payload.type === 'useItem') {
      triggerPlayerUseItem(room, player);
    } else if (payload.type === 'quickChat') {
      const qc = QUICK_CHATS[String(payload.key || '')];
      if (qc) {
        player.chatText = qc.text;
        player.chatTone = qc.tone;
        player.chatTimer = 3.0;
      }
    } else if (payload.type === 'emote') {
      const key = String(payload.emote || '');
      if (['1', '2', '3', '4'].includes(key)) {
        player.emote = key;
        player.emoteTimer = 2.5;
      }
    }
  });

  /**
   * 终局认亲秘密投票提交
   */
  socket.on('submitVote', (payload = {}, ack) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.state !== 'DEDUCTION_VOTE') return;
    const player = room.players.find(p => p.id === info.playerId);
    if (!player) return;

    const isLoneWolf = Boolean(payload.isLoneWolf);
    let selectedIds = [];
    if (!isLoneWolf && Array.isArray(payload.selectedIds)) {
      const validSet = new Set(room.players.filter(p => p.id !== player.id).map(p => p.id));
      selectedIds = Array.from(new Set(payload.selectedIds.map(String))).filter(id => validSet.has(id));
    }

    player.vote = {
      submitted: true,
      isLoneWolf,
      selectedIds
    };

    if (typeof ack === 'function') ack({ ok: true, vote: player.vote });
    emitPerPlayerState(room, 'voteProgress');

    if (room.players.every(p => p.vote.submitted)) {
      finishMatch(room);
    }
  });

  /**
   * 终局结算后：再来一局（重新随机阵营）或 返回大厅
   */
  socket.on('playAgain', (payload = {}, ack) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.state !== 'FINAL_RESULT') return;
    if (room.hostId !== info.playerId) {
      if (typeof ack === 'function') ack({ ok: false, error: '等待房主发起下一局' });
      return;
    }

    if (payload.backToLobby) {
      room.state = 'LOBBY';
      syncRoomTeamConfig(room);
      broadcastLobbyState(room);
      if (typeof ack === 'function') ack({ ok: true });
    } else {
      const res = startNewMatch(room);
      if (typeof ack === 'function') ack(res);
    }
  });

  /**
   * 轻量网络延迟探测（客户端每 3 秒测一次真实 RTT）
   */
  socket.on('pingCheck', (clientTs, ack) => {
    if (typeof ack === 'function') ack(clientTs);
  });

  /**
   * 主动退出房间
   */
  socket.on('leaveRoom', () => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    socketIndex.delete(socket.id);
    socket.leave(info.roomCode);
    const room = rooms.get(info.roomCode);
    if (!room) return;
    const player = room.players.find(p => p.id === info.playerId);
    if (player) {
      detachPlayerFromRoom(room, player);
    }
  });

  /**
   * 断线处理：保留位置 30 秒，支持刷新或手机切后台无感重连
   */
  socket.on('disconnect', () => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    socketIndex.delete(socket.id);

    const room = rooms.get(info.roomCode);
    if (!room) return;
    const player = room.players.find(p => p.id === info.playerId);
    if (!player) return;

    player.connected = false;
    player.socketId = null;
    player.inputX = 0;
    player.inputY = 0;

    if (room.state === 'LOBBY') {
      broadcastLobbyState(room);
    }

    player.disconnectTimer = setTimeout(() => {
      if (!player.connected) {
        detachPlayerFromRoom(room, player);
      }
    }, RECONNECT_GRACE_MS);
  });
});

  return { getRoomCount: () => rooms.size };
}

module.exports = { attachCampaignNamespace };
