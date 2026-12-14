/**
 * server.js
 * 《表面队友 2.0：潮玩机甲工坊大逃亡》权威服务端
 * - 1600x1120 无缝五大主题车间大地图、20Hz 实时射击/翻滚/弹道与 3 种机械怪潮 AI
 * - 强团队协作：搬运与传接能量核心、队友按开关开激光门、倒地 1.8s 拉起救援、医疗站回血、修电闸
 * - 强猜忌心理战：黑心内鬼专属 3 大破坏技（全厂停电手电筒视野+黑灯偷袭 / 电池掉包假核爆黑烟 / 释放机械怪潮）
 * - 紧急拍铃对质会议（一键甩锅短语 + 自由聊天 + 弹簧弹飞放逐）
 * - 严格的按 Socket 防泄密裁剪（Per-Socket Projection + 停电服务端视野裁剪）
 */

const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const {
  TILE_SIZE,
  GRID_COLS,
  GRID_ROWS,
  WORLD_W,
  WORLD_H,
  AVATAR_COLORS,
  QUICK_CHATS,
  MEETING_PHRASES,
  buildWorkshopMap,
  getZoneNameAt
} = require('./map');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  transports: ['websocket', 'polling'],
  perMessageDeflate: false,
  pingInterval: 10000,
  pingTimeout: 20000
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/healthz', (_req, res) => {
  res.status(200).json({ ok: true, version: '2.0', rooms: rooms.size });
});

// ======================== 核心玩法与物理常量 ========================
const TICK_RATE = 20;
const DT = 1 / TICK_RATE;

const PLAYER_RADIUS = 15;
const PLAYER_MAX_HP = 100;
const BASE_SPEED = 205;
const CARRY_SPEED_MULT = 0.78;
const OVERDRIVE_SPEED_MULT = 1.28;

const DASH_DURATION = 0.22;
const DASH_SPEED = 540;
const DASH_COOLDOWN = 2.2;

const SHOOT_COOLDOWN = 0.32;
const OVERDRIVE_SHOOT_COOLDOWN = 0.20;
const BULLET_SPEED = 600;
const BULLET_RADIUS = 6;
const BULLET_DMG_MONSTER = 35;
const BULLET_DMG_SABOTAGE = 36; // 停电黑灯时内鬼子弹对好人造成伤害

const CORE_TARGET_ENERGY = 100;
const CORE_DELIVER_GAIN = 20;   // 5 颗真核充满 100%，节奏更充实有拉锯感
const FAKE_CORE_PENALTY = 20;   // 假核延迟 2.5s 爆黑烟倒扣 20%

const REVIVE_TIME = 1.8;
const BLEEDOUT_TIME = 18.0;
const PORTAL_COOLDOWN = 3.0;

const BLACKOUT_DURATION = 16.0;
const BLACKOUT_CD = 24.0;
const FAKE_CORE_CD = 12.0;
const HORDE_CD = 25.0;
const AGENT_BLACKOUT_VISION = 240;
const SABOTEUR_BLACKOUT_VISION = 440;

const ROLE_INTRO_TIME = 4.5;
const MATCH_DURATION = 210.0;   // 3 分 30 秒完整对局
const MEETING_TIME = 28.0;
const EJECTION_TIME = 4.5;
const MEETING_GLOBAL_CD = 28.0;
const POD_LAUNCH_COUNTDOWN = 8.0;
const RECONNECT_GRACE_MS = 30000;

const AI_NAMES = ['暴走积木(AI)', '戏精豆豆(AI)', '电锯侠(AI)', '奶爸机甲(AI)', '老六特工(AI)', '闪电泡芙(AI)'];

const rooms = new Map();
const socketIndex = new Map();

// ======================== 基础工具函数 ========================
function randomRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  } while (rooms.has(code));
  return code;
}

function randomToken() {
  return 'tok_' + Math.random().toString(36).slice(2, 11) + Date.now().toString(36);
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function shuffle(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function pickUnusedColor(room) {
  const used = new Set(room.players.map(p => p.avatarColor));
  const pool = AVATAR_COLORS.filter(c => !used.has(c));
  const list = pool.length ? pool : AVATAR_COLORS;
  return list[Math.floor(Math.random() * list.length)];
}

function getRecommendedSaboteurs(count) {
  return count >= 6 ? 2 : 1;
}

// ======================== 玩家与房间工厂 ========================
function createPlayer({ id, name, sessionToken, socketId, avatarColor, isAI = false }) {
  return {
    id,
    name: String(name || '神秘机甲').slice(0, 12),
    sessionToken,
    socketId,
    isAI,
    connected: true,
    disconnectTimer: null,
    avatarColor,

    // 秘密身份：'AGENT' | 'SABOTEUR'（严禁泄露给其他客户端）
    role: 'AGENT',

    // 位置与战斗状态
    x: 800,
    y: 560,
    vx: 0,
    vy: 0,
    inputX: 0,
    inputY: 0,
    aimAngle: -Math.PI / 2,
    hp: PLAYER_MAX_HP,
    shield: 0,
    downed: false,
    eliminated: false,
    escaped: false,
    bleedoutTimer: 0,
    reviveProgress: 0,
    reviverId: null,

    dashTimer: 0,
    dashCooldown: 0,
    dashVx: 0,
    dashVy: 0,
    shootCooldown: 0,
    invulnTimer: 0,
    overdriveTimer: 0,
    portalCooldown: 0,
    knockbackTimer: 0,
    knockbackVx: 0,
    knockbackVy: 0,

    // 搬运能量核心
    carryingCoreId: null,
    // 紧急会议拍铃次数（每人每局 1 次）
    bellsLeft: 1,

    // 内鬼专属破坏冷却
    sabotageCd: {
      blackout: 6,
      fakeCore: 0,
      horde: 8
    },

    // 局内快捷喊话气泡
    chatText: null,
    chatTone: 'coop',
    chatTimer: 0,

    // 紧急会议投票
    meetingVote: null, // targetPlayerId | 'SKIP' | null

    // 局内荣誉战绩统计
    stats: {
      kills: 0,
      coresDelivered: 0,
      fakeCoresPlanted: 0,
      revives: 0,
      blackouts: 0,
      sabotageHits: 0,
      powerFixes: 0,
      score: 0
    },

    // AI 大脑状态
    ai: isAI ? {
      rethinkTimer: 0,
      path: [],
      targetX: 800,
      targetY: 560,
      chatCooldown: 5 + Math.random() * 7,
      voteDelay: 2.5 + Math.random() * 4.0,
      meetingSpoke: false
    } : null
  };
}

function createRoom(hostName, existingToken, soloDebug = false) {
  const code = randomRoomCode();
  const room = {
    code,
    state: 'LOBBY', // LOBBY | ROLE_INTRO | PLAYING | MEETING | EJECTION | FINAL_RESULT
    hostId: null,
    soloDebugMode: false,
    rolePreference: 'RANDOM', // 仅单人调试生效: 'RANDOM' | 'AGENT' | 'SABOTEUR'
    saboteurCountSetting: 0,  // 0 = 自动推荐 (3~5人1内鬼, 6~8人2内鬼)

    players: [],
    playerSeq: 1,

    map: buildWorkshopMap(),
    stateTimer: 0,
    matchElapsed: 0,

    // 核心玩法实体
    reactorEnergy: 0,
    escapeOpen: false,
    podCountdown: 0,
    gateOpen: false,
    blackoutTimer: 0,
    powerFixProgress: 0,
    meetingCooldown: 12,
    pendingFakeBombs: [], // { timer, x, y, planterName }
    recentDeliveries: [], // { name, time } 用于假电池爆炸后给出悬疑线索

    cores: [],     // { id, x, y, carrierId, isFake, delivered }
    monsters: [],  // { id, type, x, y, hp, maxHp, speed, vx, vy, angle, attackCd, chargeTimer, chargeVx, chargeVy, hitFlash }
    bullets: [],   // { id, ownerId, isMonster, canHitPlayers, x, y, vx, vy, life, color }
    saws: [],      // { id, x, y, angle, t }
    supplies: [],  // { id, type, x, y, active, respawnTimer }
    monsterSeq: 1,
    bulletSeq: 1,
    coreSeq: 1,
    monsterSpawnTimer: 3.0,

    // 紧急会议数据
    meeting: null,
    ejection: null,
    finalSummary: null,

    pendingEvents: [],
    banner: null
  };

  const token = existingToken || randomToken();
  const host = createPlayer({
    id: `p_${room.playerSeq++}`,
    name: hostName || '机甲队长',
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
  return { room, player: host };
}

function setSoloDebugBots(room, enabled) {
  if (room.state !== 'LOBBY') return;
  room.soloDebugMode = Boolean(enabled);
  if (!room.soloDebugMode) {
    room.players = room.players.filter(p => !p.isAI);
    room.rolePreference = 'RANDOM';
  } else {
    // 单人调试补齐至 4 人（3特工 vs 1内鬼，团队配合+猜忌体验最佳！）
    let idx = 0;
    while (room.players.length < 4) {
      const name = AI_NAMES[idx % AI_NAMES.length];
      idx++;
      if (room.players.some(p => p.name === name)) continue;
      room.players.push(createPlayer({
        id: `bot_${room.playerSeq++}`,
        name,
        sessionToken: randomToken(),
        socketId: null,
        avatarColor: pickUnusedColor(room),
        isAI: true
      }));
    }
  }
}

function addBanner(room, text, style = 'info', durationMs = 4500) {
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

// ======================== 碰撞与视线几何 ========================
function resolveEntityWalls(ent, radius, room, blockClosedGate = true) {
  const grid = room.map.grid;
  const cc = Math.floor(ent.x / TILE_SIZE);
  const cr = Math.floor(ent.y / TILE_SIZE);

  for (let r = cr - 1; r <= cr + 1; r++) {
    if (r < 0 || r >= GRID_ROWS) continue;
    for (let c = cc - 1; c <= cc + 1; c++) {
      if (c < 0 || c >= GRID_COLS) continue;
      if (grid[r][c] !== '#') continue;
      pushCircleOutRect(ent, radius, c * TILE_SIZE, r * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    }
  }

  // 西北激光安全门关闭时阻挡通行
  if (blockClosedGate && !room.gateOpen) {
    const g = room.map.laserGate;
    pushCircleOutRect(ent, radius, g.x, g.y, g.w, g.h);
  }

  // 中央反应堆物理基座碰撞
  const rx = room.map.reactor.x;
  const ry = room.map.reactor.y;
  const minR = room.map.reactor.radius + radius;
  const dx = ent.x - rx;
  const dy = ent.y - ry;
  const d = Math.hypot(dx, dy);
  if (d < minR && d > 1e-3) {
    ent.x = rx + (dx / d) * minR;
    ent.y = ry + (dy / d) * minR;
  }

  ent.x = clamp(ent.x, TILE_SIZE + radius, WORLD_W - TILE_SIZE - radius);
  ent.y = clamp(ent.y, TILE_SIZE + radius, WORLD_H - TILE_SIZE - radius);
}

function pushCircleOutRect(ent, radius, rx, ry, rw, rh) {
  const cx = clamp(ent.x, rx, rx + rw);
  const cy = clamp(ent.y, ry, ry + rh);
  const dx = ent.x - cx;
  const dy = ent.y - cy;
  const distSq = dx * dx + dy * dy;
  if (distSq < radius * radius) {
    if (distSq > 1e-6) {
      const dist = Math.sqrt(distSq);
      const pen = radius - dist;
      ent.x += (dx / dist) * pen;
      ent.y += (dy / dist) * pen;
    } else {
      const left = ent.x - rx;
      const right = rx + rw - ent.x;
      const top = ent.y - ry;
      const bottom = ry + rh - ent.y;
      const m = Math.min(left, right, top, bottom);
      if (m === left) ent.x = rx - radius;
      else if (m === right) ent.x = rx + rw + radius;
      else if (m === top) ent.y = ry - radius;
      else ent.y = ry + rh + radius;
    }
  }
}

function isPointWall(grid, x, y) {
  const c = Math.floor(x / TILE_SIZE);
  const r = Math.floor(y / TILE_SIZE);
  if (r < 0 || r >= GRID_ROWS || c < 0 || c >= GRID_COLS) return true;
  return grid[r][c] === '#';
}

// 网格 BFS 寻路（供 AI 队友/内鬼与机械怪绕墙追击）
function findGridPath(grid, sx, sy, gx, gy, avoidGate = false) {
  const sc = clamp(Math.floor(sx / TILE_SIZE), 1, GRID_COLS - 2);
  const sr = clamp(Math.floor(sy / TILE_SIZE), 1, GRID_ROWS - 2);
  const gc = clamp(Math.floor(gx / TILE_SIZE), 1, GRID_COLS - 2);
  const gr = clamp(Math.floor(gy / TILE_SIZE), 1, GRID_ROWS - 2);
  if (sc === gc && sr === gr) return [{ x: gx, y: gy }];

  const visited = new Uint8Array(GRID_COLS * GRID_ROWS);
  const parent = new Int16Array(GRID_COLS * GRID_ROWS).fill(-1);
  const startIdx = sr * GRID_COLS + sc;
  const goalIdx = gr * GRID_COLS + gc;
  visited[startIdx] = 1;
  const q = [startIdx];
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  let found = false;
  while (q.length > 0) {
    const cur = q.shift();
    if (cur === goalIdx) { found = true; break; }
    const r = Math.floor(cur / GRID_COLS);
    const c = cur % GRID_COLS;
    for (const [dc, dr] of dirs) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 1 || nc >= GRID_COLS - 1 || nr < 1 || nr >= GRID_ROWS - 1) continue;
      const nIdx = nr * GRID_COLS + nc;
      if (visited[nIdx]) continue;
      if (grid[nr][nc] === '#') continue;
      if (avoidGate && nc === 5 && nr >= 5 && nr <= 7) continue;
      // 避开中央反应堆中心 2x2 占位格
      if (nc >= 19 && nc <= 20 && nr >= 13 && nr <= 14 && nIdx !== goalIdx) continue;
      visited[nIdx] = 1;
      parent[nIdx] = cur;
      q.push(nIdx);
    }
  }

  if (!found) return [];
  const path = [];
  let cur = goalIdx;
  while (cur !== -1 && cur !== startIdx) {
    path.push({
      x: (cur % GRID_COLS) * TILE_SIZE + TILE_SIZE / 2,
      y: Math.floor(cur / GRID_COLS) * TILE_SIZE + TILE_SIZE / 2
    });
    cur = parent[cur];
  }
  path.reverse();
  if (path.length > 0) path[path.length - 1] = { x: gx, y: gy };
  return path;
}

// ======================== 开局与实体刷新 ========================
function spawnInitialCores(room) {
  room.cores = [];
  const spots = shuffle(room.map.coreSpawns).slice(0, 5);
  for (const sp of spots) {
    room.cores.push({
      id: `core_${room.coreSeq++}`,
      x: sp.x,
      y: sp.y,
      carrierId: null,
      isFake: false,
      delivered: false
    });
  }
}

function ensureCoresAvailable(room) {
  const active = room.cores.filter(c => !c.delivered);
  const needed = Math.max(0, Math.ceil((CORE_TARGET_ENERGY - room.reactorEnergy) / CORE_DELIVER_GAIN));
  const desired = Math.min(5, Math.max(3, needed + 1));
  if (active.length < desired) {
    const candidates = shuffle(room.map.coreSpawns).filter(sp =>
      !active.some(c => Math.hypot(c.x - sp.x, c.y - sp.y) < 70)
    );
    if (candidates.length > 0) {
      const sp = candidates[0];
      room.cores.push({
        id: `core_${room.coreSeq++}`,
        x: sp.x,
        y: sp.y,
        carrierId: null,
        isFake: false,
        delivered: false
      });
    }
  }
}

function spawnMonster(room, forcedType = null, forcedVent = null) {
  if (room.monsters.length >= 12) return;
  const vent = forcedVent || room.map.monsterVents[Math.floor(Math.random() * room.map.monsterVents.length)];
  const r = Math.random();
  const type = forcedType || (r < 0.56 ? 'SPIDER' : r < 0.80 ? 'ROLLER' : 'TURRET');

  const cfg = {
    SPIDER: { hp: 62, speed: 122, radius: 14 },
    ROLLER: { hp: 130, speed: 84, radius: 18 },
    TURRET: { hp: 96, speed: 48, radius: 16 }
  }[type];

  room.monsters.push({
    id: `mob_${room.monsterSeq++}`,
    type,
    x: vent.x + (Math.random() - 0.5) * 32,
    y: vent.y + (Math.random() - 0.5) * 32,
    hp: cfg.hp,
    maxHp: cfg.hp,
    speed: cfg.speed,
    radius: cfg.radius,
    vx: 0,
    vy: 0,
    angle: 0,
    attackCd: 0.9 + Math.random() * 0.8,
    chargeTimer: 0,
    chargeWarmup: 0,
    chargeVx: 0,
    chargeVy: 0,
    hitFlash: 0,
    rethinkTimer: 0,
    path: []
  });
}

function resetPlayersToHub(room, healPartial = false) {
  const spawns = shuffle(room.map.playerSpawns);
  room.players.forEach((p, i) => {
    if (p.eliminated || p.escaped) return;
    const sp = spawns[i % spawns.length];
    p.x = sp.x;
    p.y = sp.y;
    p.vx = 0;
    p.vy = 0;
    p.inputX = 0;
    p.inputY = 0;
    p.dashTimer = 0;
    p.knockbackTimer = 0;
    p.carryingCoreId = null;
    if (healPartial) {
      p.downed = false;
      p.bleedoutTimer = 0;
      p.reviveProgress = 0;
      p.hp = Math.max(p.hp, 70);
    }
    if (p.ai) {
      p.ai.path = [];
      p.ai.rethinkTimer = 0.2;
    }
  });
  // 会议回归时，所有被扛在身上的核心掉回原地或刷新点
  for (const c of room.cores) {
    if (!c.delivered) c.carrierId = null;
  }
}

function startNewMatch(room) {
  if (room.players.length < 3 || room.players.length > 8) {
    return { ok: false, error: '房间人数需在 3 ~ 8 人之间才能发车！' };
  }

  room.map = buildWorkshopMap();
  const total = room.players.length;
  const sabCount = room.saboteurCountSetting > 0
    ? Math.min(Math.max(1, room.saboteurCountSetting), Math.floor((total - 1) / 2) || 1)
    : getRecommendedSaboteurs(total);

  // 随机分配好人特工与黑心内鬼（单人调试支持身份体验偏好）
  const shuffledColors = shuffle(AVATAR_COLORS);
  const host = room.players.find(p => p.id === room.hostId);
  const roleMap = new Map();

  if (room.soloDebugMode && host && room.rolePreference !== 'RANDOM') {
    const others = shuffle(room.players.filter(p => p.id !== host.id));
    if (room.rolePreference === 'SABOTEUR') {
      roleMap.set(host.id, 'SABOTEUR');
      others.forEach((p, idx) => roleMap.set(p.id, idx < sabCount - 1 ? 'SABOTEUR' : 'AGENT'));
    } else {
      roleMap.set(host.id, 'AGENT');
      others.forEach((p, idx) => roleMap.set(p.id, idx < sabCount ? 'SABOTEUR' : 'AGENT'));
    }
  } else {
    const pool = [];
    for (let i = 0; i < sabCount; i++) pool.push('SABOTEUR');
    while (pool.length < total) pool.push('AGENT');
    const mixed = shuffle(pool);
    room.players.forEach((p, i) => roleMap.set(p.id, mixed[i]));
  }

  room.players.forEach((p, i) => {
    p.role = roleMap.get(p.id) || 'AGENT';
    p.avatarColor = shuffledColors[i % shuffledColors.length];
    p.hp = PLAYER_MAX_HP;
    p.shield = 0;
    p.downed = false;
    p.eliminated = false;
    p.escaped = false;
    p.bleedoutTimer = 0;
    p.reviveProgress = 0;
    p.reviverId = null;
    p.dashTimer = 0;
    p.dashCooldown = 0;
    p.shootCooldown = 0;
    p.invulnTimer = 1.5;
    p.overdriveTimer = 0;
    p.portalCooldown = 0;
    p.knockbackTimer = 0;
    p.carryingCoreId = null;
    p.bellsLeft = 1;
    p.sabotageCd = { blackout: 8, fakeCore: 0, horde: 10 };
    p.chatText = null;
    p.chatTimer = 0;
    p.meetingVote = null;
    p.stats = {
      kills: 0, coresDelivered: 0, fakeCoresPlanted: 0,
      revives: 0, blackouts: 0, sabotageHits: 0, powerFixes: 0, score: 0
    };
  });

  room.reactorEnergy = 0;
  room.escapeOpen = false;
  room.podCountdown = 0;
  room.gateOpen = false;
  room.blackoutTimer = 0;
  room.powerFixProgress = 0;
  room.meetingCooldown = 14;
  room.pendingFakeBombs = [];
  room.recentDeliveries = [];
  room.bullets = [];
  room.monsters = [];
  room.meeting = null;
  room.ejection = null;
  room.finalSummary = null;
  room.pendingEvents = [];
  room.banner = null;

  room.saws = room.map.sawTracks.map(t => ({
    id: t.id, x: t.x1, y: t.y1, angle: 0, t: t.phase
  }));
  const supTypes = ['HEAL', 'OVERDRIVE', 'SHIELD', 'HEAL'];
  room.supplies = room.map.supplySpots.map((sp, i) => ({
    id: `sup_${i + 1}`,
    type: supTypes[i % supTypes.length],
    x: sp.x,
    y: sp.y,
    active: true,
    respawnTimer: 0
  }));

  spawnInitialCores(room);
  resetPlayersToHub(room, false);

  // 开局先在外围车间刷 4 只机械怪营造紧张动感
  for (let i = 0; i < 4; i++) {
    spawnMonster(room, i === 3 ? 'TURRET' : 'SPIDER', room.map.monsterVents[i % room.map.monsterVents.length]);
  }

  room.state = 'ROLE_INTRO';
  room.stateTimer = ROLE_INTRO_TIME;
  room.matchElapsed = 0;
  room.monsterSpawnTimer = 5.5;

  emitPerPlayerPhase(room, 'roleIntro');
  return { ok: true };
}

function beginPlaying(room, resumed = false) {
  room.state = 'PLAYING';
  if (!resumed) {
    room.stateTimer = MATCH_DURATION;
    addBanner(room, '⚡ 行动开始！清怪护送 4 颗能量核心进中央反应堆，小心身边的黑心内鬼！', 'info', 5200);
  } else {
    addBanner(room, '🔄 会议结束！工坊行动继续，保持警惕！', 'info', 4000);
  }
  emitPerPlayerPhase(room, 'phaseChange');
}

// ======================== 玩家伤害、倒地、救援与胜负判定 ========================
function damagePlayer(room, victim, amount, sourceLabel = 'monster', attacker = null) {
  if (victim.downed || victim.eliminated || victim.escaped) return;
  if (victim.invulnTimer > 0 || victim.dashTimer > 0) return;

  let rem = amount;
  if (victim.shield > 0) {
    const absorbed = Math.min(victim.shield, rem);
    victim.shield -= absorbed;
    rem -= absorbed;
  }
  victim.hp = Math.max(0, victim.hp - rem);
  victim.invulnTimer = 0.32;

  pushEvent(room, { type: 'playerHit', x: victim.x, y: victim.y, dmg: Math.round(amount), sound: 'hit' });

  if (attacker && attacker.role === 'SABOTEUR' && victim.role === 'AGENT') {
    attacker.stats.sabotageHits++;
    attacker.stats.score += 20;
  }

  if (victim.hp <= 0) {
    victim.downed = true;
    victim.bleedoutTimer = BLEEDOUT_TIME;
    victim.reviveProgress = 0;
    victim.reviverId = null;
    // 倒地时松开手上的能量核心
    if (victim.carryingCoreId) {
      const core = room.cores.find(c => c.id === victim.carryingCoreId);
      if (core) {
        core.carrierId = null;
        core.x = victim.x;
        core.y = victim.y;
      }
      victim.carryingCoreId = null;
    }
    const zone = getZoneNameAt(victim.x, victim.y);
    addBanner(room, `🆘 ${victim.name} 在【${zone}】倒地求救！快去贴近 1.8 秒拉起 TA！`, 'warn', 4800);
    pushEvent(room, { type: 'playerDown', x: victim.x, y: victim.y, sound: 'down' });
  }
}

function checkWinConditions(room) {
  if (room.state !== 'PLAYING' && room.state !== 'EJECTION') return false;

  const agents = room.players.filter(p => p.role === 'AGENT');
  const saboteurs = room.players.filter(p => p.role === 'SABOTEUR');

  const activeAgents = agents.filter(p => !p.eliminated);
  const standingAgents = agents.filter(p => !p.eliminated && !p.downed);
  const aliveSaboteurs = saboteurs.filter(p => !p.eliminated);
  const escapedAgents = agents.filter(p => p.escaped);

  // 1. 内鬼全部被会议弹飞放逐 -> 特工大胜！
  if (aliveSaboteurs.length === 0) {
    finishMatch(room, 'AGENT', '全部黑心内鬼已被弹簧弹飞放逐！正牌特工队完胜！');
    return true;
  }

  // 2. 逃生舱开启且所有存活未淘汰的特工已撤离，或撤离倒计时结束且至少1名特工进舱 -> 特工大胜！
  if (room.escapeOpen) {
    const remainingUnescapedAgents = activeAgents.filter(p => !p.escaped);
    if (escapedAgents.length > 0 && remainingUnescapedAgents.length === 0) {
      finishMatch(room, 'AGENT', '反应堆充能 100%！特工小队全员乘逃生舱成功撤离！');
      return true;
    }
    if (room.podCountdown > 0 && room.podCountdown <= DT && escapedAgents.length > 0) {
      finishMatch(room, 'AGENT', `逃生舱点火升空！${escapedAgents.length} 名特工携核心成功撤离！`);
      return true;
    }
  }

  // 3. 所有未撤离的好人全部倒地或被淘汰（且无人撤离） -> 内鬼大胜！
  if (standingAgents.length === 0 && escapedAgents.length === 0) {
    finishMatch(room, 'SABOTEUR', '所有正牌特工已被机械怪潮与暗算全员放倒！黑心内鬼夺取了工坊！');
    return true;
  }

  // 4. 会议放逐导致存活内鬼人数 >= 存活好人人数（且特工未撤离） -> 内鬼掌控局势获胜！
  if (room.state === 'EJECTION' && aliveSaboteurs.length >= activeAgents.length && escapedAgents.length === 0) {
    finishMatch(room, 'SABOTEUR', '黑心内鬼靠神级演技掌控了投票权，彻底接管机甲工坊！');
    return true;
  }

  // 5. 210 秒倒计时耗尽
  if (room.state === 'PLAYING' && room.stateTimer <= 0) {
    if (escapedAgents.length > 0) {
      finishMatch(room, 'AGENT', `倒计时结束，已有 ${escapedAgents.length} 名特工冲入逃生舱撤离成功！`);
    } else {
      finishMatch(room, 'SABOTEUR', '工坊倒计时归零，反应堆未能完成撤离！黑心内鬼完美拖延获胜！');
    }
    return true;
  }

  return false;
}

function finishMatch(room, winnerRole, winReason) {
  room.state = 'FINAL_RESULT';
  room.stateTimer = 0;

  // 计算每位玩家最终表现分
  for (const p of room.players) {
    if (p.role === winnerRole) p.stats.score += 100;
    if (p.escaped) p.stats.score += 50;
  }

  const pickTop = (fn) => room.players.slice().sort(fn)[0];
  const slayer = pickTop((a, b) => b.stats.kills - a.stats.kills || b.stats.score - a.stats.score);
  const savior = pickTop((a, b) => (b.stats.revives * 2 + b.stats.coresDelivered) - (a.stats.revives * 2 + a.stats.coresDelivered));
  const actor = pickTop((a, b) => {
    const as = a.role === 'SABOTEUR' ? (a.stats.fakeCoresPlanted * 3 + a.stats.blackouts * 2 + a.stats.sabotageHits + 5) : 0;
    const bs = b.role === 'SABOTEUR' ? (b.stats.fakeCoresPlanted * 3 + b.stats.blackouts * 2 + b.stats.sabotageHits + 5) : 0;
    return bs - as;
  });
  const mvp = pickTop((a, b) => b.stats.score - a.stats.score);

  const awards = [
    {
      id: 'MECH_SLAYER',
      title: '机甲清道夫',
      playerName: slayer.name,
      avatarColor: slayer.avatarColor,
      detail: `击毁机械怪 ${slayer.stats.kills} 台`
    },
    {
      id: 'TEAM_HERO',
      title: '工坊劳模',
      playerName: savior.name,
      avatarColor: savior.avatarColor,
      detail: `搬运真核 ${savior.stats.coresDelivered} 颗 · 救人 ${savior.stats.revives} 次`
    },
    {
      id: 'SHADOW_ACTOR',
      title: '影帝破坏王',
      playerName: actor.name,
      avatarColor: actor.avatarColor,
      detail: `拉闸停电 ${actor.stats.blackouts} 次 · 掉包假核 ${actor.stats.fakeCoresPlanted} 次`
    },
    {
      id: 'MATCH_MVP',
      title: '全场最佳 MVP',
      playerName: mvp.name,
      avatarColor: mvp.avatarColor,
      detail: `综合表现 ${mvp.stats.score} 分`
    }
  ];

  room.finalSummary = {
    winnerRole,
    winnerTitle: winnerRole === 'AGENT' ? '正牌特工队 获胜！' : '黑心内鬼 获胜！',
    winReason,
    reactorEnergy: Math.round(room.reactorEnergy),
    awards,
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      isAI: p.isAI,
      avatarColor: p.avatarColor,
      role: p.role,
      roleName: p.role === 'SABOTEUR' ? '黑心内鬼' : '正牌特工',
      escaped: p.escaped,
      eliminated: p.eliminated,
      stats: p.stats
    })).sort((a, b) => b.stats.score - a.stats.score)
  };

  io.to(room.code).emit('finalResult', {
    roomCode: room.code,
    hostId: room.hostId,
    summary: room.finalSummary
  });
}

// ======================== 紧急会议与投票放逐 ========================
function startEmergencyMeeting(room, caller, reasonText) {
  if (room.state !== 'PLAYING') return;
  room.state = 'MEETING';
  room.stateTimer = MEETING_TIME;
  room.blackoutTimer = 0; // 开会期间全厂亮灯对质
  room.bullets = [];

  for (const p of room.players) {
    p.meetingVote = null;
    if (p.ai) {
      p.ai.voteDelay = 3.0 + Math.random() * 5.0;
      p.ai.meetingSpoke = false;
    }
  }

  room.meeting = {
    callerId: caller.id,
    callerName: caller.name,
    reason: reasonText,
    messages: [
      {
        id: `m_${Date.now()}`,
        system: true,
        text: `🚨 ${caller.name} ${reasonText}！全员立即对质投票！`
      }
    ]
  };

  broadcastMeetingState(room);
}

function addMeetingMessage(room, sender, text) {
  if (!room.meeting) return;
  const clean = String(text || '').trim().slice(0, 60);
  if (!clean) return;
  room.meeting.messages.push({
    id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    senderId: sender.id,
    senderName: sender.name,
    avatarColor: sender.avatarColor,
    text: clean
  });
  if (room.meeting.messages.length > 30) room.meeting.messages.shift();
  broadcastMeetingState(room);
}

function broadcastMeetingState(room) {
  if (!room.meeting) return;
  const aliveVoters = room.players.filter(p => !p.eliminated && !p.escaped);
  const votedCount = aliveVoters.filter(p => p.meetingVote !== null).length;

  for (const viewer of room.players) {
    if (viewer.isAI || !viewer.connected || !viewer.socketId) continue;
    const sock = io.sockets.sockets.get(viewer.socketId);
    if (!sock) continue;

    // 严格防泄密：会议中只给内鬼标出同伴，绝不给好人泄露任何人的 role！
    const saboteurIds = viewer.role === 'SABOTEUR'
      ? room.players.filter(p => p.role === 'SABOTEUR').map(p => p.id)
      : [];

    sock.emit('meetingState', {
      timeLeft: Math.max(0, Math.ceil(room.stateTimer)),
      callerName: room.meeting.callerName,
      reason: room.meeting.reason,
      messages: room.meeting.messages,
      phrases: MEETING_PHRASES,
      votedCount,
      totalVoters: aliveVoters.length,
      myVote: viewer.meetingVote,
      canVote: !viewer.eliminated && !viewer.escaped,
      myRole: viewer.role,
      saboteurIds,
      players: room.players.map(p => ({
        id: p.id,
        name: p.name,
        avatarColor: p.avatarColor,
        eliminated: p.eliminated,
        downed: p.downed,
        escaped: p.escaped,
        hasVoted: p.meetingVote !== null
      }))
    });
  }
}

function resolveMeetingVotes(room) {
  const aliveVoters = room.players.filter(p => !p.eliminated && !p.escaped);
  const tally = new Map();
  let skipVotes = 0;

  for (const v of aliveVoters) {
    if (!v.meetingVote || v.meetingVote === 'SKIP') {
      skipVotes++;
    } else {
      tally.set(v.meetingVote, (tally.get(v.meetingVote) || 0) + 1);
    }
  }

  let topId = null;
  let topVotes = 0;
  let tied = false;
  for (const [id, cnt] of tally.entries()) {
    if (cnt > topVotes) {
      topVotes = cnt;
      topId = id;
      tied = false;
    } else if (cnt === topVotes && cnt > 0) {
      tied = true;
    }
  }

  let ejectedPlayer = null;
  let headline = '票数平局或多数选择跳过，无人被弹簧弹飞！';
  let revealRoleText = '';

  if (topId && !tied && topVotes > skipVotes) {
    ejectedPlayer = room.players.find(p => p.id === topId && !p.eliminated);
    if (ejectedPlayer) {
      ejectedPlayer.eliminated = true;
      ejectedPlayer.downed = false;
      headline = `${ejectedPlayer.name} 被巨型潮玩弹簧弹飞出了工坊！`;
      revealRoleText = ejectedPlayer.role === 'SABOTEUR'
        ? '🎉 太神了！TA 果然是【黑心内鬼】！'
        : '😱 完蛋！TA 竟然是无辜的【正牌特工】...';
    }
  }

  const tallyList = room.players.map(p => ({
    id: p.id,
    name: p.name,
    avatarColor: p.avatarColor,
    votes: tally.get(p.id) || 0
  }));

  room.state = 'EJECTION';
  room.stateTimer = EJECTION_TIME;
  room.meetingCooldown = MEETING_GLOBAL_CD;
  room.ejection = {
    headline,
    revealRoleText,
    ejectedName: ejectedPlayer ? ejectedPlayer.name : null,
    ejectedColor: ejectedPlayer ? ejectedPlayer.avatarColor : null,
    wasSaboteur: ejectedPlayer ? ejectedPlayer.role === 'SABOTEUR' : null,
    skipVotes,
    tallyList
  };

  io.to(room.code).emit('ejectionResult', room.ejection);
}

// ======================== 玩家主动技能：射击、翻滚、互动、内鬼破坏 ========================
function triggerPlayerShoot(room, player, aimAngle) {
  if (room.state !== 'PLAYING') return;
  if (player.downed || player.eliminated || player.escaped) return;
  if (player.carryingCoreId) return; // 搬运核心时双手占满不能开枪，强迫队友护送！
  if (player.shootCooldown > 0) return;

  if (typeof aimAngle === 'number' && !Number.isNaN(aimAngle)) {
    player.aimAngle = aimAngle;
  }

  player.shootCooldown = player.overdriveTimer > 0 ? OVERDRIVE_SHOOT_COOLDOWN : SHOOT_COOLDOWN;

  // 内鬼在全厂停电期间，开出的脉冲弹可以直接重创好人！（外观完全一致，制造黑灯惨案！）
  const canHitPlayers = player.role === 'SABOTEUR' && room.blackoutTimer > 0;
  const bx = player.x + Math.cos(player.aimAngle) * 18;
  const by = player.y + Math.sin(player.aimAngle) * 18;

  room.bullets.push({
    id: `b_${room.bulletSeq++}`,
    ownerId: player.id,
    isMonster: false,
    canHitPlayers,
    x: bx,
    y: by,
    vx: Math.cos(player.aimAngle) * BULLET_SPEED,
    vy: Math.sin(player.aimAngle) * BULLET_SPEED,
    life: 0.72,
    color: player.overdriveTimer > 0 ? '#facc15' : '#38bdf8'
  });

  pushEvent(room, { type: 'shoot', x: bx, y: by, angle: player.aimAngle, sound: 'shoot' });
}

function triggerPlayerDash(room, player) {
  if (room.state !== 'PLAYING') return;
  if (player.downed || player.eliminated || player.escaped) return;
  if (player.dashCooldown > 0 || player.dashTimer > 0) return;

  const hasDir = Math.hypot(player.inputX, player.inputY) > 0.1;
  const ang = hasDir ? Math.atan2(player.inputY, player.inputX) : player.aimAngle;
  player.dashTimer = DASH_DURATION;
  player.dashCooldown = DASH_COOLDOWN;
  player.dashVx = Math.cos(ang) * DASH_SPEED;
  player.dashVy = Math.sin(ang) * DASH_SPEED;

  pushEvent(room, { type: 'dash', x: player.x, y: player.y, angle: ang, sound: 'dash' });
}

function deliverCoreToReactor(room, player, core) {
  core.delivered = true;
  core.carrierId = null;
  player.carryingCoreId = null;

  room.recentDeliveries.push({ name: player.name, time: room.matchElapsed });
  if (room.recentDeliveries.length > 4) room.recentDeliveries.shift();

  if (core.isFake) {
    // 假电池：表面亮绿灯 2.5s 后突然冒黑烟爆炸倒扣 20% 能量！
    player.stats.fakeCoresPlanted++;
    player.stats.score += 45;
    room.pendingFakeBombs.push({
      timer: 2.5,
      x: room.map.reactor.x,
      y: room.map.reactor.y,
      planterName: player.name
    });
    pushEvent(room, {
      type: 'coreDeliver',
      x: room.map.reactor.x,
      y: room.map.reactor.y,
      sound: 'deliver'
    });
    pushEvent(room, {
      type: 'floatText',
      x: player.x,
      y: player.y - 24,
      text: '假电池已潜伏(2.5s后引爆)!',
      color: '#f43f5e',
      targetPlayerId: player.id
    });
  } else {
    player.stats.coresDelivered++;
    player.stats.score += 40;
    room.reactorEnergy = Math.min(CORE_TARGET_ENERGY, room.reactorEnergy + CORE_DELIVER_GAIN);
    pushEvent(room, {
      type: 'coreDeliver',
      x: room.map.reactor.x,
      y: room.map.reactor.y,
      sound: 'deliver'
    });
    pushEvent(room, {
      type: 'floatText',
      x: room.map.reactor.x,
      y: room.map.reactor.y - 36,
      text: `+${CORE_DELIVER_GAIN}% 能量!`,
      color: '#22c55e'
    });
    if (room.reactorEnergy >= CORE_TARGET_ENERGY && !room.escapeOpen) {
      room.escapeOpen = true;
      addBanner(room, '🚀 反应堆充能 100%！上方【逃生舱门】已开启，快冲进去撤离！', 'success', 6000);
      pushEvent(room, { type: 'escapeOpen', x: room.map.escapePod.x, y: room.map.escapePod.y, sound: 'escapeOpen' });
    } else {
      addBanner(room, `🔋 ${player.name} 交付了能量核心！反应堆进度 ${Math.round(room.reactorEnergy)}%`, 'info', 3400);
    }
  }
  ensureCoresAvailable(room);
}

function triggerPlayerInteract(room, player) {
  if (room.state !== 'PLAYING') return;
  if (player.downed || player.eliminated || player.escaped) return;

  // 1. 若正扛着能量核心：在反应堆附近直接交付，否则向前方抛传接力给队友！
  if (player.carryingCoreId) {
    const core = room.cores.find(c => c.id === player.carryingCoreId);
    if (core) {
      const dReactor = Math.hypot(player.x - room.map.reactor.x, player.y - room.map.reactor.y);
      if (dReactor <= room.map.reactor.interactRadius) {
        deliverCoreToReactor(room, player, core);
        return;
      }
      // 向前投掷传球 46px（队友接力神操作！）
      core.carrierId = null;
      player.carryingCoreId = null;
      const dropPos = {
        x: player.x + Math.cos(player.aimAngle) * 44,
        y: player.y + Math.sin(player.aimAngle) * 44
      };
      resolveEntityWalls(dropPos, 12, room, true);
      core.x = dropPos.x;
      core.y = dropPos.y;
      pushEvent(room, { type: 'coreDrop', x: core.x, y: core.y, sound: 'pickup' });
      return;
    }
    player.carryingCoreId = null;
  }

  // 2. 停电时靠近东南【总电闸】：立刻修复供电（+35分，立大功证明好人身份！）
  if (room.blackoutTimer > 0) {
    const dSw = Math.hypot(player.x - room.map.powerSwitch.x, player.y - room.map.powerSwitch.y);
    if (dSw <= room.map.powerSwitch.interactRadius) {
      room.blackoutTimer = 0;
      player.stats.powerFixes++;
      player.stats.score += 35;
      addBanner(room, `💡 ${player.name} 拉上总电闸恢复了全厂照明！`, 'success', 4200);
      pushEvent(room, { type: 'powerRestored', x: room.map.powerSwitch.x, y: room.map.powerSwitch.y, sound: 'deliver' });
      return;
    }
  }

  // 3. 靠近中央【紧急拍铃台】：召开紧急会议！
  const dBell = Math.hypot(player.x - room.map.meetingBell.x, player.y - room.map.meetingBell.y);
  if (dBell <= room.map.meetingBell.interactRadius) {
    if (room.meetingCooldown > 0) {
      pushEvent(room, {
        type: 'floatText',
        x: player.x,
        y: player.y - 24,
        text: `拍铃冷却中 (${Math.ceil(room.meetingCooldown)}s)`,
        color: '#fbbf24',
        targetPlayerId: player.id
      });
      return;
    }
    if (player.bellsLeft <= 0) {
      pushEvent(room, {
        type: 'floatText',
        x: player.x,
        y: player.y - 24,
        text: '你的拍铃次数已用完',
        color: '#f87171',
        targetPlayerId: player.id
      });
      return;
    }
    player.bellsLeft--;
    startEmergencyMeeting(room, player, '拍响了中央紧急警铃');
    return;
  }

  // 4. 靠近地上未被扛起的能量核心：扛起核心！
  for (const core of room.cores) {
    if (core.delivered || core.carrierId) continue;
    if (Math.hypot(player.x - core.x, player.y - core.y) <= 44) {
      core.carrierId = player.id;
      player.carryingCoreId = core.id;
      pushEvent(room, { type: 'corePickup', x: core.x, y: core.y, sound: 'pickup' });
      return;
    }
  }
}

function triggerReportBody(room, player) {
  if (room.state !== 'PLAYING') return;
  if (player.downed || player.eliminated || player.escaped) return;
  const nearDowned = room.players.find(p =>
    p.id !== player.id && (p.downed || p.eliminated) && Math.hypot(p.x - player.x, p.y - player.y) <= 85
  );
  if (nearDowned) {
    const z = getZoneNameAt(nearDowned.x, nearDowned.y);
    startEmergencyMeeting(room, player, `在【${z}】发现了倒地的 ${nearDowned.name} 并拉响警报`);
  } else {
    pushEvent(room, {
      type: 'floatText',
      x: player.x,
      y: player.y - 24,
      text: '附近没有倒地队友可报告',
      color: '#cbd5e1',
      targetPlayerId: player.id
    });
  }
}

function triggerSabotage(room, player, kind) {
  if (room.state !== 'PLAYING') return;
  if (player.role !== 'SABOTEUR') return; // 严格权限校验！
  if (player.downed || player.eliminated || player.escaped) return;

  if (kind === 'BLACKOUT') {
    if (player.sabotageCd.blackout > 0 || room.blackoutTimer > 0) return;
    player.sabotageCd.blackout = BLACKOUT_CD;
    room.blackoutTimer = BLACKOUT_DURATION;
    player.stats.blackouts++;
    player.stats.score += 25;
    addBanner(room, '🔦 警告！全厂突发停电！快去东南【机甲发射台】拉总电闸复电！(小心黑灯偷袭)', 'danger', 5500);
    pushEvent(room, { type: 'blackoutStart', x: player.x, y: player.y, sound: 'alarm' });
  } else if (kind === 'FAKE_CORE') {
    if (player.sabotageCd.fakeCore > 0) return;
    let targetCore = player.carryingCoreId
      ? room.cores.find(c => c.id === player.carryingCoreId)
      : room.cores.find(c => !c.delivered && !c.carrierId && Math.hypot(c.x - player.x, c.y - player.y) <= 56);
    if (!targetCore || targetCore.isFake) {
      pushEvent(room, {
        type: 'floatText',
        x: player.x,
        y: player.y - 24,
        text: '请先扛起或靠近一颗真能量核再掉包!',
        color: '#fda4af',
        targetPlayerId: player.id
      });
      return;
    }
    targetCore.isFake = true;
    player.sabotageCd.fakeCore = FAKE_CORE_CD;
    pushEvent(room, {
      type: 'floatText',
      x: player.x,
      y: player.y - 26,
      text: '😈 已偷偷掉包成假电池! 交付后爆扣-20%',
      color: '#fb7185',
      targetPlayerId: player.id,
      sound: 'sabotage'
    });
  } else if (kind === 'HORDE') {
    if (player.sabotageCd.horde > 0) return;
    player.sabotageCd.horde = HORDE_CD;
    player.stats.score += 20;
    for (let i = 0; i < 4; i++) {
      spawnMonster(room, i === 0 ? 'ROLLER' : 'SPIDER', room.map.monsterVents[i % room.map.monsterVents.length]);
    }
    addBanner(room, '🤖 警报！有人偷偷打开了放怪闸门，大批机械狂潮涌入工坊！', 'danger', 4800);
    pushEvent(room, { type: 'hordeAlert', x: 800, y: 560, sound: 'alarm' });
  }
}

// ======================== 戏精级 AI 队友 & AI 内鬼大脑 ========================
function updateAIBot(room, bot, botIndex) {
  if (bot.eliminated || bot.escaped || bot.downed) {
    bot.inputX = 0;
    bot.inputY = 0;
    return;
  }

  const ai = bot.ai;
  ai.rethinkTimer -= DT;
  ai.chatCooldown -= DT;

  // 1. 面对近距离机械怪：如果没扛核，自动精准瞄准射击清怪！（展现超强并肩作战感！）
  let nearestMob = null;
  let mobDist = Infinity;
  for (const m of room.monsters) {
    const d = Math.hypot(m.x - bot.x, m.y - bot.y);
    if (d < mobDist) { mobDist = d; nearestMob = m; }
  }

  // 内鬼在停电黑灯时，如果附近有落单好人，会阴险地偷偷开枪偷袭！
  if (bot.role === 'SABOTEUR' && room.blackoutTimer > 0 && !bot.carryingCoreId) {
    const prey = room.players.find(p =>
      p.role === 'AGENT' && !p.downed && !p.eliminated && !p.escaped &&
      Math.hypot(p.x - bot.x, p.y - bot.y) < 230
    );
    if (prey) {
      bot.aimAngle = Math.atan2(prey.y - bot.y, prey.x - bot.x);
      if (bot.shootCooldown <= 0) triggerPlayerShoot(room, bot, bot.aimAngle);
    }
  }

  if (nearestMob && mobDist < 280 && !bot.carryingCoreId) {
    bot.aimAngle = Math.atan2(nearestMob.y - bot.y, nearestMob.x - bot.x);
    if (bot.shootCooldown <= 0) {
      triggerPlayerShoot(room, bot, bot.aimAngle);
    }
    // 怪物贴脸时灵活翻滚躲避！
    if (mobDist < 62 && bot.dashCooldown <= 0) {
      bot.inputX = (bot.x - nearestMob.x) / (mobDist || 1);
      bot.inputY = (bot.y - nearestMob.y) / (mobDist || 1);
      triggerPlayerDash(room, bot);
    }
  }

  // 2. 内鬼 AI 定时偷偷发动破坏技能
  if (bot.role === 'SABOTEUR') {
    if (bot.carryingCoreId) {
      const c = room.cores.find(x => x.id === bot.carryingCoreId);
      if (c && !c.isFake && bot.sabotageCd.fakeCore <= 0 && Math.random() < 0.08) {
        triggerSabotage(room, bot, 'FAKE_CORE');
      }
    }
    if (room.matchElapsed > 18 && bot.sabotageCd.blackout <= 0 && room.blackoutTimer <= 0 && Math.random() < 0.012) {
      triggerSabotage(room, bot, 'BLACKOUT');
    } else if (room.matchElapsed > 26 && bot.sabotageCd.horde <= 0 && room.monsters.length < 7 && Math.random() < 0.01) {
      triggerSabotage(room, bot, 'HORDE');
    }
  }

  // 3. 偶发场景化喊话气泡（增强派对活人感）
  if (ai.chatCooldown <= 0) {
    ai.chatCooldown = 10 + Math.random() * 12;
    if (room.blackoutTimer > 0) {
      bot.chatText = QUICK_CHATS['3'].text;
      bot.chatTone = 'sus';
      bot.chatTimer = 3.0;
    } else if (bot.carryingCoreId) {
      bot.chatText = QUICK_CHATS['2'].text;
      bot.chatTone = 'coop';
      bot.chatTimer = 2.8;
    } else if (Math.random() < 0.35) {
      bot.chatText = QUICK_CHATS['6'].text;
      bot.chatTone = 'coop';
      bot.chatTimer = 2.6;
    }
  }

  // 4. 靠近目标自动执行互动（扛核心、交反应堆、拉总电闸）
  if (bot.carryingCoreId) {
    if (Math.hypot(bot.x - room.map.reactor.x, bot.y - room.map.reactor.y) <= room.map.reactor.interactRadius - 6) {
      triggerPlayerInteract(room, bot);
    }
  } else {
    if (room.blackoutTimer > 0 && bot.role === 'AGENT' &&
      Math.hypot(bot.x - room.map.powerSwitch.x, bot.y - room.map.powerSwitch.y) <= room.map.powerSwitch.interactRadius - 6) {
      triggerPlayerInteract(room, bot);
    } else {
      const nearCore = room.cores.find(c => !c.delivered && !c.carrierId && Math.hypot(c.x - bot.x, c.y - bot.y) <= 40);
      if (nearCore && !room.escapeOpen) {
        triggerPlayerInteract(room, bot);
      }
    }
  }

  // 5. 高层目标寻路决策
  if (ai.rethinkTimer <= 0) {
    ai.rethinkTimer = 0.5 + Math.random() * 0.25;
    let gx = bot.x, gy = bot.y;
    let chosen = false;

    // 优先级 1：逃生舱开了（好人全力冲逃生舱！）
    if (!chosen && room.escapeOpen && bot.role === 'AGENT') {
      gx = room.map.escapePod.x;
      gy = room.map.escapePod.y;
      chosen = true;
    }

    // 优先级 2：有队友倒地求救 -> 好人 AI 立刻冲过去拉人！（极致团队感）
    if (!chosen && bot.role === 'AGENT' && !bot.carryingCoreId) {
      const downedMate = room.players.find(p => p.id !== bot.id && p.downed && !p.eliminated);
      if (downedMate) {
        gx = downedMate.x;
        gy = downedMate.y;
        chosen = true;
      }
    }

    // 优先级 3：全厂停电 -> 派 1 名好人去拉总电闸修电
    if (!chosen && room.blackoutTimer > 0 && bot.role === 'AGENT' && !bot.carryingCoreId && botIndex % 2 === 0) {
      gx = room.map.powerSwitch.x;
      gy = room.map.powerSwitch.y;
      chosen = true;
    }

    // 优先级 4：正扛着核心 -> 运回中央反应堆
    if (!chosen && bot.carryingCoreId) {
      gx = room.map.reactor.x + (botIndex % 2 === 0 ? -64 : 64);
      gy = room.map.reactor.y;
      chosen = true;
    }

    // 优先级 4.5：若 220px 内有机械怪，先优先清怪掩护队友（增强并肩作战感、避免 AI 18 秒速通搬完）
    if (!chosen && nearestMob && mobDist < 220 && !bot.carryingCoreId) {
      gx = bot.x + (bot.x - nearestMob.x) * 0.35;
      gy = bot.y + (bot.y - nearestMob.y) * 0.35;
      chosen = true;
    }

    // 优先级 5：去捡最近的可达能量核心（内鬼也假装去搬核，或者找机会掉包！）
    if (!chosen && !room.escapeOpen && (room.matchElapsed > 8 || botIndex === 0)) {
      let bestCore = null;
      let bestD = Infinity;
      for (const c of room.cores) {
        if (c.delivered || c.carrierId) continue;
        // 避开激光门后面如果没人踩开关
        if (!room.gateOpen && c.x < 200 && c.y < 420) continue;
        const d = Math.hypot(c.x - bot.x, c.y - bot.y);
        if (d < bestD) { bestD = d; bestCore = c; }
      }
      if (bestCore) {
        gx = bestCore.x;
        gy = bestCore.y;
        chosen = true;
      }
    }

    // 优先级 6：血量低去医疗站或护送持核队友
    if (!chosen) {
      const carrier = room.players.find(p => p.id !== bot.id && p.carryingCoreId);
      if (carrier) {
        gx = carrier.x;
        gy = carrier.y;
      } else if (bot.hp < 55) {
        gx = room.map.medStation.x;
        gy = room.map.medStation.y;
      } else {
        gx = room.map.reactor.x + Math.cos(room.matchElapsed + botIndex * 2) * 140;
        gy = room.map.reactor.y + Math.sin(room.matchElapsed + botIndex * 2) * 140;
      }
    }

    ai.path = findGridPath(room.map.grid, bot.x, bot.y, gx, gy, !room.gateOpen);
    ai.targetX = gx;
    ai.targetY = gy;
  }

  let wpX = ai.targetX;
  let wpY = ai.targetY;
  while (ai.path.length > 0) {
    const wp = ai.path[0];
    if (Math.hypot(wp.x - bot.x, wp.y - bot.y) < 16) {
      ai.path.shift();
    } else {
      wpX = wp.x;
      wpY = wp.y;
      break;
    }
  }

  const dx = wpX - bot.x;
  const dy = wpY - bot.y;
  const d = Math.hypot(dx, dy);
  if (d > 6) {
    bot.inputX = dx / d;
    bot.inputY = dy / d;
    if (!nearestMob || mobDist >= 280) {
      bot.aimAngle = Math.atan2(dy, dx);
    }
  } else {
    bot.inputX = 0;
    bot.inputY = 0;
  }
}

// ======================== 20Hz 主循环：PLAYING 阶段 ========================
function stepPlayingRoom(room) {
  room.matchElapsed += DT;
  room.stateTimer = Math.max(0, room.stateTimer - DT);
  if (room.meetingCooldown > 0) room.meetingCooldown = Math.max(0, room.meetingCooldown - DT);
  if (room.blackoutTimer > 0) {
    room.blackoutTimer = Math.max(0, room.blackoutTimer - DT);
    if (room.blackoutTimer === 0) {
      addBanner(room, '💡 备用电源已接通，工坊恢复全亮！', 'info', 3000);
    }
  }

  // 1. 假电池延迟引爆（2.5s 后黑烟大爆炸，倒扣反应堆能量 -20%！）
  for (let i = room.pendingFakeBombs.length - 1; i >= 0; i--) {
    const fb = room.pendingFakeBombs[i];
    fb.timer -= DT;
    if (fb.timer <= 0) {
      room.pendingFakeBombs.splice(i, 1);
      room.reactorEnergy = Math.max(0, room.reactorEnergy - FAKE_CORE_PENALTY);
      if (room.reactorEnergy < CORE_TARGET_ENERGY) room.escapeOpen = false;
      const suspects = Array.from(new Set(room.recentDeliveries.slice(-2).map(x => x.name))).join(' / ');
      addBanner(
        room,
        `💥 假电池爆炸！反应堆倒扣 -${FAKE_CORE_PENALTY}%！近期交货嫌疑：${suspects || '未知'}`,
        'danger',
        6200
      );
      pushEvent(room, { type: 'fakeBomb', x: fb.x, y: fb.y, sound: 'explosion' });
      ensureCoresAvailable(room);
    }
  }

  // 2. 机械怪波次持续刷新（保持地图爽快战斗密度）
  room.monsterSpawnTimer -= DT;
  const maxMonsters = Math.min(10, 4 + Math.floor(room.players.length * 0.9) + Math.floor(room.matchElapsed / 45));
  if (room.monsterSpawnTimer <= 0) {
    room.monsterSpawnTimer = room.escapeOpen ? 4.2 : 6.2;
    if (room.monsters.length < maxMonsters) {
      spawnMonster(room);
    }
  }

  // 3. 更新往复轨道玩具电锯
  for (let i = 0; i < room.saws.length; i++) {
    const saw = room.saws[i];
    const tr = room.map.sawTracks[i];
    const trackLen = Math.hypot(tr.x2 - tr.x1, tr.y2 - tr.y1) || 1;
    saw.t += (DT * tr.speed) / trackLen;
    const wave = 0.5 - 0.5 * Math.cos(saw.t * Math.PI);
    saw.x = tr.x1 + (tr.x2 - tr.x1) * wave;
    saw.y = tr.y1 + (tr.y2 - tr.y1) * wave;
    saw.angle += DT * 14;
  }

  // 4. 更新 AI 机器人
  let aiIdx = 0;
  for (const p of room.players) {
    if (p.isAI) updateAIBot(room, p, aiIdx++);
  }

  // 5. 更新玩家计时器、位移与协作互动
  const wasGateOpen = room.gateOpen;
  let someoneOnSwitch = false;

  for (const p of room.players) {
    if (p.dashCooldown > 0) p.dashCooldown = Math.max(0, p.dashCooldown - DT);
    if (p.shootCooldown > 0) p.shootCooldown = Math.max(0, p.shootCooldown - DT);
    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - DT);
    if (p.overdriveTimer > 0) p.overdriveTimer = Math.max(0, p.overdriveTimer - DT);
    if (p.portalCooldown > 0) p.portalCooldown = Math.max(0, p.portalCooldown - DT);
    if (p.chatTimer > 0) {
      p.chatTimer -= DT;
      if (p.chatTimer <= 0) p.chatText = null;
    }
    if (p.role === 'SABOTEUR') {
      if (p.sabotageCd.blackout > 0) p.sabotageCd.blackout = Math.max(0, p.sabotageCd.blackout - DT);
      if (p.sabotageCd.fakeCore > 0) p.sabotageCd.fakeCore = Math.max(0, p.sabotageCd.fakeCore - DT);
      if (p.sabotageCd.horde > 0) p.sabotageCd.horde = Math.max(0, p.sabotageCd.horde - DT);
    }

    if (p.eliminated || p.escaped) continue;

    // 倒地流血计时 + 队友贴近 1.8s 拉起救援！
    if (p.downed) {
      p.vx = 0;
      p.vy = 0;
      const rescuer = room.players.find(other =>
        other.id !== p.id && !other.downed && !other.eliminated && !other.escaped &&
        Math.hypot(other.x - p.x, other.y - p.y) <= 52
      );
      if (rescuer) {
        p.reviverId = rescuer.id;
        p.reviveProgress += DT;
        if (p.reviveProgress >= REVIVE_TIME) {
          p.downed = false;
          p.hp = 68;
          p.invulnTimer = 2.0;
          p.reviveProgress = 0;
          p.reviverId = null;
          rescuer.stats.revives++;
          rescuer.stats.score += 35;
          addBanner(room, `💖 ${rescuer.name} 冒死拉起了倒地的 ${p.name}！`, 'success', 3800);
          pushEvent(room, { type: 'revive', x: p.x, y: p.y, sound: 'revive' });
        }
      } else {
        p.reviverId = null;
        p.reviveProgress = Math.max(0, p.reviveProgress - DT * 0.6);
        p.bleedoutTimer -= DT;
        if (p.bleedoutTimer <= 0) {
          p.eliminated = true;
          p.downed = false;
          addBanner(room, `💀 ${p.name} 救援超时退场！`, 'danger', 4200);
        }
      }
      continue;
    }

    // 正常移动 / 翻滚冲刺 / 击退
    let mvx = 0, mvy = 0;
    if (p.knockbackTimer > 1e-6) {
      p.knockbackTimer = Math.max(0, p.knockbackTimer - DT);
      mvx = p.knockbackVx;
      mvy = p.knockbackVy;
    } else if (p.dashTimer > 1e-6) {
      p.dashTimer = Math.max(0, p.dashTimer - DT);
      mvx = p.dashVx;
      mvy = p.dashVy;
    } else {
      let ix = p.inputX, iy = p.inputY;
      const mag = Math.hypot(ix, iy);
      if (mag > 0.01) {
        if (mag > 1) { ix /= mag; iy /= mag; }
        let spd = BASE_SPEED;
        if (p.carryingCoreId) spd *= CARRY_SPEED_MULT;
        if (p.overdriveTimer > 0) spd *= OVERDRIVE_SPEED_MULT;
        mvx = ix * spd;
        mvy = iy * spd;
      }
    }
    p.vx = mvx;
    p.vy = mvy;

    for (let s = 0; s < 2; s++) {
      p.x += mvx * (DT / 2);
      p.y += mvy * (DT / 2);
      resolveEntityWalls(p, PLAYER_RADIUS, room, true);
    }

    // 同步扛着的能量核心位置
    if (p.carryingCoreId) {
      const core = room.cores.find(c => c.id === p.carryingCoreId);
      if (core) {
        core.x = p.x;
        core.y = p.y - 22;
        // 扛着核贴近中央反应堆直接自动交付（手感更丝滑！）
        if (Math.hypot(p.x - room.map.reactor.x, p.y - room.map.reactor.y) <= room.map.reactor.interactRadius - 12) {
          deliverCoreToReactor(room, p, core);
        }
      }
    }

    // 踩住西北激光门开关
    if (Math.hypot(p.x - room.map.laserGate.switchX, p.y - room.map.laserGate.switchY) <= room.map.laserGate.switchRadius + 10) {
      someoneOnSwitch = true;
    }

    // 工坊医疗站持续回血
    if (p.hp < PLAYER_MAX_HP && Math.hypot(p.x - room.map.medStation.x, p.y - room.map.medStation.y) <= room.map.medStation.radius) {
      p.hp = Math.min(PLAYER_MAX_HP, p.hp + 15 * DT);
    }

    // 双向彩虹传送管
    if (p.portalCooldown <= 0) {
      for (let idx = 0; idx < room.map.portals.length; idx++) {
        const pt = room.map.portals[idx];
        if (Math.hypot(p.x - pt.x, p.y - pt.y) <= pt.radius + 4) {
          const dest = room.map.portals[(idx + 1) % room.map.portals.length];
          const fromX = p.x, fromY = p.y;
          p.x = dest.x;
          p.y = dest.y;
          p.portalCooldown = PORTAL_COOLDOWN;
          pushEvent(room, { type: 'portalWarp', fromX, fromY, x: dest.x, y: dest.y, sound: 'portal' });
          break;
        }
      }
    }

    // 拾取随机补给箱（回血 / 超载射速 / 护盾）
    for (const sup of room.supplies) {
      if (!sup.active) continue;
      if (Math.hypot(p.x - sup.x, p.y - sup.y) <= 28) {
        sup.active = false;
        sup.respawnTimer = 26.0;
        let msg = '';
        if (sup.type === 'HEAL') {
          p.hp = Math.min(PLAYER_MAX_HP, p.hp + 45);
          msg = '+45 维修包!';
        } else if (sup.type === 'OVERDRIVE') {
          p.overdriveTimer = 8.0;
          msg = '⚡ 射速超载 8s!';
        } else {
          p.shield = Math.min(50, p.shield + 40);
          msg = '🛡️ +40 能量护盾!';
        }
        pushEvent(room, { type: 'floatText', x: sup.x, y: sup.y - 16, text: msg, color: '#34d399', targetPlayerId: p.id, sound: 'pickup' });
      }
    }

    // 轨道玩具圆锯伤害判定
    for (const saw of room.saws) {
      const dSaw = Math.hypot(p.x - saw.x, p.y - saw.y);
      if (dSaw <= PLAYER_RADIUS + 18) {
        damagePlayer(room, p, 28, 'saw');
        const nx = (p.x - saw.x) / (dSaw || 1);
        const ny = (p.y - saw.y) / (dSaw || 1);
        p.knockbackTimer = 0.22;
        p.knockbackVx = nx * 360;
        p.knockbackVy = ny * 360;
      }
    }

    // 逃生舱撤离判定
    if (room.escapeOpen && p.role === 'AGENT' &&
      Math.hypot(p.x - room.map.escapePod.x, p.y - room.map.escapePod.y) <= room.map.escapePod.radius) {
      p.escaped = true;
      addBanner(room, `🚀 ${p.name} 已进入逃生舱！`, 'success', 3200);
      pushEvent(room, { type: 'escapeEnter', x: p.x, y: p.y, sound: 'deliver' });
      const activeAgents = room.players.filter(x => x.role === 'AGENT' && !x.eliminated);
      const escapedAgents = activeAgents.filter(x => x.escaped);
      if (escapedAgents.length >= Math.ceil(activeAgents.length / 2) && room.podCountdown <= 0) {
        room.podCountdown = POD_LAUNCH_COUNTDOWN;
        addBanner(room, `⏳ 逃生舱 ${POD_LAUNCH_COUNTDOWN} 秒后点火升空！其余特工快冲！`, 'gold', 4500);
      }
    }
  }

  // 更新补给箱重生
  for (const sup of room.supplies) {
    if (!sup.active) {
      sup.respawnTimer -= DT;
      if (sup.respawnTimer <= 0) sup.active = true;
    }
  }

  // 更新西北激光门状态（若突然关门把人夹在激光上，电飞！）
  room.gateOpen = someoneOnSwitch;
  if (wasGateOpen && !room.gateOpen) {
    const g = room.map.laserGate;
    for (const p of room.players) {
      if (p.downed || p.eliminated || p.escaped) continue;
      if (p.x >= g.x - 10 && p.x <= g.x + g.w + 10 && p.y >= g.y && p.y <= g.y + g.h) {
        damagePlayer(room, p, 24, 'laser');
        p.x = p.x < g.x + g.w / 2 ? g.x - PLAYER_RADIUS - 4 : g.x + g.w + PLAYER_RADIUS + 4;
      }
    }
  }

  // 逃生舱倒计时推进
  if (room.podCountdown > 0) {
    room.podCountdown = Math.max(0, room.podCountdown - DT);
  }

  // 6. 更新机械怪 AI 与攻击
  const standingPlayers = room.players.filter(p => !p.downed && !p.eliminated && !p.escaped);
  for (let i = room.monsters.length - 1; i >= 0; i--) {
    const m = room.monsters[i];
    if (m.hitFlash > 0) m.hitFlash = Math.max(0, m.hitFlash - DT);
    if (m.attackCd > 0) m.attackCd = Math.max(0, m.attackCd - DT);
    m.rethinkTimer -= DT;

    // 找最近的存活玩家（平等追击所有角色，绝不借怪物仇恨泄露谁是内鬼！）
    let target = null;
    let bestD = Infinity;
    for (const p of standingPlayers) {
      const d = Math.hypot(p.x - m.x, p.y - m.y);
      if (d < bestD) { bestD = d; target = p; }
    }

    if (target) {
      const ang = Math.atan2(target.y - m.y, target.x - m.x);
      m.angle = ang;

      if (m.type === 'TURRET') {
        // 激光炮台怪：保持中距离慢速移动并周期发射橙红能量弹
        if (bestD > 260) {
          m.vx = Math.cos(ang) * m.speed;
          m.vy = Math.sin(ang) * m.speed;
        } else {
          m.vx = 0;
          m.vy = 0;
        }
        if (bestD < 360 && m.attackCd <= 0) {
          m.attackCd = 2.0;
          room.bullets.push({
            id: `mb_${room.bulletSeq++}`,
            ownerId: m.id,
            isMonster: true,
            canHitPlayers: true,
            x: m.x + Math.cos(ang) * 18,
            y: m.y + Math.sin(ang) * 18,
            vx: Math.cos(ang) * 290,
            vy: Math.sin(ang) * 290,
            life: 1.4,
            color: '#fb923c'
          });
        }
      } else if (m.type === 'ROLLER') {
        // 圆锯冲锋机：蓄力 0.55s 后高速冲撞！
        if (m.chargeTimer > 0) {
          m.chargeTimer -= DT;
          m.vx = m.chargeVx;
          m.vy = m.chargeVy;
        } else if (m.chargeWarmup > 0) {
          m.chargeWarmup -= DT;
          m.vx = 0;
          m.vy = 0;
          if (m.chargeWarmup <= 0) {
            m.chargeTimer = 0.65;
            m.chargeVx = Math.cos(m.angle) * 290;
            m.chargeVy = Math.sin(m.angle) * 290;
          }
        } else if (bestD < 210 && m.attackCd <= 0) {
          m.chargeWarmup = 0.5;
          m.attackCd = 3.2;
        } else {
          moveMonsterToward(room, m, target);
        }
      } else {
        // 发条蜘蛛：灵巧绕墙追击
        moveMonsterToward(room, m, target);
      }

      m.x += m.vx * DT;
      m.y += m.vy * DT;
      resolveEntityWalls(m, m.radius, room, true);

      // 近战碰撞伤害
      if (Math.hypot(target.x - m.x, target.y - m.y) <= m.radius + PLAYER_RADIUS + 2 && m.attackCd <= 0 && m.type !== 'TURRET') {
        m.attackCd = m.type === 'ROLLER' ? 1.1 : 0.85;
        damagePlayer(room, target, m.type === 'ROLLER' ? 28 : 18, 'monster');
        const nx = (target.x - m.x) / (bestD || 1);
        const ny = (target.y - m.y) / (bestD || 1);
        target.knockbackTimer = 0.16;
        target.knockbackVx = nx * 240;
        target.knockbackVy = ny * 240;
      }
    }
  }

  // 7. 更新脉冲弹道与命中判定
  for (let i = room.bullets.length - 1; i >= 0; i--) {
    const b = room.bullets[i];
    b.life -= DT;
    b.x += b.vx * DT;
    b.y += b.vy * DT;

    if (b.life <= 0 || isPointWall(room.map.grid, b.x, b.y)) {
      room.bullets.splice(i, 1);
      continue;
    }

    let consumed = false;
    if (!b.isMonster) {
      // 玩家子弹命中机械怪
      for (let j = room.monsters.length - 1; j >= 0; j--) {
        const m = room.monsters[j];
        if (Math.hypot(b.x - m.x, b.y - m.y) <= m.radius + BULLET_RADIUS) {
          m.hp -= BULLET_DMG_MONSTER;
          m.hitFlash = 0.14;
          m.x += (b.vx / BULLET_SPEED) * 8;
          m.y += (b.vy / BULLET_SPEED) * 8;
          resolveEntityWalls(m, m.radius, room, true);
          pushEvent(room, { type: 'mobHit', x: b.x, y: b.y, sound: 'mobHit' });
          if (m.hp <= 0) {
            room.monsters.splice(j, 1);
            const shooter = room.players.find(p => p.id === b.ownerId);
            if (shooter) {
              shooter.stats.kills++;
              shooter.stats.score += 15;
              pushEvent(room, {
                type: 'floatText',
                x: m.x,
                y: m.y - 14,
                text: '+15 拆毁!',
                color: '#fde047',
                targetPlayerId: shooter.id
              });
            }
            pushEvent(room, { type: 'mobKill', x: m.x, y: m.y, sound: 'mobKill' });
          }
          consumed = true;
          break;
        }
      }
    }

    // 怪物子弹 OR 内鬼停电暗算子弹命中玩家
    if (!consumed && b.canHitPlayers) {
      const attacker = b.isMonster ? null : room.players.find(p => p.id === b.ownerId);
      for (const p of standingPlayers) {
        if (p.id === b.ownerId) continue;
        // 内鬼子弹不误伤同伙内鬼
        if (attacker && attacker.role === 'SABOTEUR' && p.role === 'SABOTEUR') continue;
        if (Math.hypot(b.x - p.x, b.y - p.y) <= PLAYER_RADIUS + BULLET_RADIUS) {
          damagePlayer(room, p, b.isMonster ? 20 : BULLET_DMG_SABOTAGE, b.isMonster ? 'turret' : 'sabotage', attacker);
          consumed = true;
          break;
        }
      }
    }

    if (consumed) room.bullets.splice(i, 1);
  }

  // 8. 胜负条件判定
  if (checkWinConditions(room)) {
    room.pendingEvents = [];
    return;
  }

  // 9. 按 Socket 严格防泄密裁剪下发 20Hz 快照
  emitPlayingSnapshot(room);
  room.pendingEvents = [];
}

function moveMonsterToward(room, m, target) {
  if (m.rethinkTimer <= 0) {
    m.rethinkTimer = 0.65 + Math.random() * 0.25;
    m.path = findGridPath(room.map.grid, m.x, m.y, target.x, target.y, !room.gateOpen);
  }
  let wx = target.x, wy = target.y;
  while (m.path.length > 0) {
    if (Math.hypot(m.path[0].x - m.x, m.path[0].y - m.y) < 18) m.path.shift();
    else { wx = m.path[0].x; wy = m.path[0].y; break; }
  }
  const dx = wx - m.x, dy = wy - m.y;
  const d = Math.hypot(dx, dy) || 1;
  m.vx = (dx / d) * m.speed;
  m.vy = (dy / d) * m.speed;
}

// ======================== 防泄密状态推送 ========================
function broadcastLobbyState(room) {
  const total = room.players.length;
  const recSab = room.saboteurCountSetting > 0 ? room.saboteurCountSetting : getRecommendedSaboteurs(total);
  const canStart = total >= 3 && total <= 8;
  io.to(room.code).emit('lobbyState', {
    roomCode: room.code,
    state: room.state,
    hostId: room.hostId,
    soloDebugMode: room.soloDebugMode,
    rolePreference: room.rolePreference,
    saboteurCount: recSab,
    canStart,
    validationMessage: canStart
      ? `已集结 ${total} 名机甲特工（含 ${recSab} 名黑心内鬼），随时发车！`
      : `还差 ${Math.max(0, 3 - total)} 人即可发车（或开启右侧“单人试玩”补齐 3 个 AI）`,
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      isAI: p.isAI,
      connected: p.connected,
      avatarColor: p.avatarColor,
      isHost: p.id === room.hostId
    }))
  });
}

function buildPhasePayload(room, viewer) {
  const saboteurPeers = viewer.role === 'SABOTEUR'
    ? room.players.filter(p => p.role === 'SABOTEUR' && p.id !== viewer.id).map(p => p.name)
    : [];
  const totalSaboteurs = room.players.filter(p => p.role === 'SABOTEUR').length;

  return {
    roomCode: room.code,
    state: room.state,
    hostId: room.hostId,
    selfId: viewer.id,
    stateTimer: Math.max(0, Number(room.stateTimer.toFixed(1))),
    myRole: viewer.role,
    saboteurPeers,
    totalSaboteurs,
    totalPlayers: room.players.length,
    quickChats: QUICK_CHATS,
    mapMeta: {
      tileSize: room.map.tileSize,
      cols: room.map.cols,
      rows: room.map.rows,
      width: room.map.width,
      height: room.map.height,
      grid: room.map.grid,
      zones: room.map.zones,
      reactor: room.map.reactor,
      escapePod: room.map.escapePod,
      meetingBell: room.map.meetingBell,
      laserGate: room.map.laserGate,
      powerSwitch: room.map.powerSwitch,
      medStation: room.map.medStation,
      portals: room.map.portals,
      sawTracks: room.map.sawTracks,
      monsterVents: room.map.monsterVents
    }
  };
}

function emitPerPlayerPhase(room, eventName) {
  for (const p of room.players) {
    if (p.isAI || !p.connected || !p.socketId) continue;
    const sock = io.sockets.sockets.get(p.socketId);
    if (!sock) continue;
    sock.emit(eventName, buildPhasePayload(room, p));
  }
}

function emitPlayingSnapshot(room) {
  const blackout = room.blackoutTimer > 0;
  const activeBanner = room.banner && room.banner.expiresAt > Date.now()
    ? { id: room.banner.id, text: room.banner.text, style: room.banner.style }
    : null;

  const publicSaws = room.saws.map(s => ({ id: s.id, x: Math.round(s.x), y: Math.round(s.y), angle: Number(s.angle.toFixed(2)) }));
  const publicSupplies = room.supplies.filter(s => s.active).map(s => ({ id: s.id, type: s.type, x: s.x, y: s.y }));

  for (const viewer of room.players) {
    if (viewer.isAI || !viewer.connected || !viewer.socketId) continue;
    const sock = io.sockets.sockets.get(viewer.socketId);
    if (!sock) continue;

    const isSab = viewer.role === 'SABOTEUR';
    const visionR = isSab ? SABOTEUR_BLACKOUT_VISION : AGENT_BLACKOUT_VISION;

    // 停电期间：服务端严格按视野裁剪远处的玩家、怪物与子弹（防抓包透视！）
    const projectedPlayers = room.players.map(p => {
      const isSelf = p.id === viewer.id;
      const dist = Math.hypot(p.x - viewer.x, p.y - viewer.y);
      const visible = !blackout || isSelf || p.downed || viewer.eliminated || viewer.escaped || dist <= visionR;
      return {
        id: p.id,
        isSelf,
        visible,
        name: visible ? p.name : '',
        avatarColor: p.avatarColor,
        // 仅内鬼互认队友，好人绝收不到 role 字段！
        isFellowSaboteur: isSab && p.role === 'SABOTEUR' && !isSelf,
        x: visible ? Math.round(p.x * 10) / 10 : -999,
        y: visible ? Math.round(p.y * 10) / 10 : -999,
        vx: visible ? Math.round(p.vx) : 0,
        vy: visible ? Math.round(p.vy) : 0,
        aimAngle: Number(p.aimAngle.toFixed(2)),
        hp: Math.round(p.hp),
        maxHp: PLAYER_MAX_HP,
        shield: Math.round(p.shield),
        downed: p.downed,
        eliminated: p.eliminated,
        escaped: p.escaped,
        bleedoutLeft: p.downed ? Number(p.bleedoutTimer.toFixed(1)) : 0,
        revivePct: p.downed ? Number((p.reviveProgress / REVIVE_TIME).toFixed(2)) : 0,
        dashing: p.dashTimer > 0,
        overdrive: p.overdriveTimer > 0,
        carryingCore: Boolean(p.carryingCoreId),
        chatText: visible ? p.chatText : null,
        chatTone: p.chatTone
      };
    });

    const projectedMonsters = room.monsters
      .filter(m => !blackout || viewer.eliminated || Math.hypot(m.x - viewer.x, m.y - viewer.y) <= visionR + 40)
      .map(m => ({
        id: m.id,
        type: m.type,
        x: Math.round(m.x),
        y: Math.round(m.y),
        hp: Math.round(m.hp),
        maxHp: m.maxHp,
        angle: Number(m.angle.toFixed(2)),
        hit: m.hitFlash > 0,
        warming: m.chargeWarmup > 0
      }));

    const projectedBullets = room.bullets
      .filter(b => !blackout || viewer.eliminated || Math.hypot(b.x - viewer.x, b.y - viewer.y) <= visionR + 80)
      .map(b => ({
        x: Math.round(b.x),
        y: Math.round(b.y),
        color: b.color,
        isMonster: b.isMonster
      }));

    // 能量核心：绝不向好人暴露 isFake！
    const projectedCores = room.cores
      .filter(c => !c.delivered)
      .map(c => ({
        id: c.id,
        x: Math.round(c.x),
        y: Math.round(c.y),
        carrierId: c.carrierId,
        isFake: isSab ? c.isFake : false
      }));

    const projectedEvents = room.pendingEvents.filter(e => !e.targetPlayerId || e.targetPlayerId === viewer.id);

    const payload = {
      t: Date.now(),
      state: room.state,
      timeLeft: Number(room.stateTimer.toFixed(1)),
      reactorEnergy: Math.round(room.reactorEnergy),
      escapeOpen: room.escapeOpen,
      podCountdown: Number(room.podCountdown.toFixed(1)),
      gateOpen: room.gateOpen,
      blackout: blackout,
      blackoutLeft: Number(room.blackoutTimer.toFixed(1)),
      meetingCooldown: Math.ceil(room.meetingCooldown),
      self: {
        id: viewer.id,
        role: viewer.role,
        hp: Math.round(viewer.hp),
        shield: Math.round(viewer.shield),
        score: viewer.stats.score,
        kills: viewer.stats.kills,
        coresDelivered: viewer.stats.coresDelivered,
        carryingCore: Boolean(viewer.carryingCoreId),
        carryingFake: isSab && viewer.carryingCoreId
          ? Boolean((room.cores.find(c => c.id === viewer.carryingCoreId) || {}).isFake)
          : false,
        dashCd: Number(viewer.dashCooldown.toFixed(2)),
        dashCdMax: DASH_COOLDOWN,
        bellsLeft: viewer.bellsLeft,
        zoneName: getZoneNameAt(viewer.x, viewer.y),
        sabotageCd: isSab ? {
          blackout: Math.ceil(viewer.sabotageCd.blackout),
          fakeCore: Math.ceil(viewer.sabotageCd.fakeCore),
          horde: Math.ceil(viewer.sabotageCd.horde)
        } : null
      },
      players: projectedPlayers,
      cores: projectedCores,
      monsters: projectedMonsters,
      bullets: projectedBullets,
      saws: publicSaws,
      supplies: publicSupplies,
      banner: activeBanner,
      events: projectedEvents
    };

    if (projectedEvents.length === 0) {
      sock.volatile.emit('gameState', payload);
    } else {
      sock.emit('gameState', payload);
    }
  }
}

// ======================== 全局 20Hz 状态机驱动 ========================
setInterval(() => {
  for (const room of rooms.values()) {
    if (room.state === 'ROLE_INTRO') {
      room.stateTimer -= DT;
      if (room.stateTimer <= 0) {
        beginPlaying(room, false);
      }
    } else if (room.state === 'PLAYING') {
      stepPlayingRoom(room);
    } else if (room.state === 'MEETING') {
      room.stateTimer -= DT;
      let changed = false;
      const alivePlayers = room.players.filter(p => !p.eliminated && !p.escaped);

      for (const p of alivePlayers) {
        if (!p.isAI || p.meetingVote !== null) continue;
        p.ai.voteDelay -= DT;
        if (!p.ai.meetingSpoke && p.ai.voteDelay < 2.0) {
          p.ai.meetingSpoke = true;
          const others = alivePlayers.filter(x => x.id !== p.id);
          if (others.length > 0) {
            const pick = others[Math.floor(Math.random() * others.length)];
            const line = p.role === 'SABOTEUR'
              ? `我刚才一直在搬电池，${pick.name} 鬼鬼祟祟的很可疑！`
              : `大家注意刚才停电和假电池，${pick.name} 你刚才在哪？`;
            addMeetingMessage(room, p, line);
          }
        }
        if (p.ai.voteDelay <= 0) {
          const others = alivePlayers.filter(x => x.id !== p.id);
          if (Math.random() < 0.45 || others.length === 0) {
            p.meetingVote = 'SKIP';
          } else {
            // 好人 AI 略微偏向怀疑真内鬼，内鬼 AI 投给好人甩锅
            const pool = p.role === 'SABOTEUR'
              ? others.filter(x => x.role === 'AGENT')
              : others;
            const list = pool.length ? pool : others;
            p.meetingVote = list[Math.floor(Math.random() * list.length)].id;
          }
          changed = true;
        }
      }

      if (changed) broadcastMeetingState(room);
      const allVoted = alivePlayers.every(p => p.meetingVote !== null);
      if (allVoted || room.stateTimer <= 0) {
        resolveMeetingVotes(room);
      }
    } else if (room.state === 'EJECTION') {
      room.stateTimer -= DT;
      if (room.stateTimer <= 0) {
        if (!checkWinConditions(room)) {
          resetPlayersToHub(room, true);
          beginPlaying(room, true);
        }
      }
    }
  }
}, 1000 / TICK_RATE);

// ======================== Socket.IO 连接与指令 ========================
function attachSocket(socket, room, player) {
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

function detachPlayer(room, player) {
  if (player.disconnectTimer) {
    clearTimeout(player.disconnectTimer);
    player.disconnectTimer = null;
  }
  if (player.carryingCoreId) {
    const c = room.cores.find(x => x.id === player.carryingCoreId);
    if (c) c.carrierId = null;
  }
  const idx = room.players.findIndex(p => p.id === player.id);
  if (idx !== -1) room.players.splice(idx, 1);

  const humans = room.players.filter(p => !p.isAI);
  if (humans.length === 0) {
    rooms.delete(room.code);
    return;
  }
  if (room.hostId === player.id) {
    room.hostId = (humans.find(p => p.connected) || humans[0]).id;
  }
  if (room.state === 'LOBBY') {
    broadcastLobbyState(room);
  }
}

io.on('connection', (socket) => {
  socket.on('createRoom', (payload = {}, ack) => {
    const name = String(payload.name || '').trim() || '潮玩特工';
    const soloDebug = Boolean(payload.soloDebug);
    const { room, player } = createRoom(name, payload.sessionToken, soloDebug);
    attachSocket(socket, room, player);
    if (typeof ack === 'function') {
      ack({ ok: true, roomCode: room.code, playerId: player.id, sessionToken: player.sessionToken, soloDebugMode: room.soloDebugMode });
    }
    broadcastLobbyState(room);
  });

  socket.on('joinRoom', (payload = {}, ack) => {
    const code = String(payload.roomCode || '').trim().toUpperCase();
    const name = String(payload.name || '').trim() || '潮玩特工';
    const token = payload.sessionToken ? String(payload.sessionToken) : '';
    const room = rooms.get(code);
    if (!room) {
      if (typeof ack === 'function') ack({ ok: false, error: '房间不存在或已解散，请检查 6 位房间码' });
      return;
    }

    // 断线重连
    let existing = room.players.find(p => !p.isAI && token && p.sessionToken === token);
    if (!existing) existing = room.players.find(p => !p.isAI && !p.connected && p.name === name);
    if (existing) {
      attachSocket(socket, room, existing);
      if (typeof ack === 'function') {
        ack({ ok: true, reconnected: true, roomCode: room.code, playerId: existing.id, sessionToken: existing.sessionToken, state: room.state });
      }
      if (room.state === 'LOBBY') broadcastLobbyState(room);
      else if (room.state === 'FINAL_RESULT' && room.finalSummary) {
        socket.emit('finalResult', { roomCode: room.code, hostId: room.hostId, summary: room.finalSummary });
      } else if (room.state === 'MEETING') {
        socket.emit('reconnectSync', buildPhasePayload(room, existing));
        broadcastMeetingState(room);
      } else {
        socket.emit('reconnectSync', buildPhasePayload(room, existing));
      }
      return;
    }

    if (room.state !== 'LOBBY') {
      if (typeof ack === 'function') ack({ ok: false, error: '该房间已开始行动，暂时无法中途加入' });
      return;
    }
    if (room.players.length >= 8) {
      const botIdx = room.players.findIndex(p => p.isAI);
      if (botIdx !== -1) room.players.splice(botIdx, 1);
      else {
        if (typeof ack === 'function') ack({ ok: false, error: '房间已满员（最多 8 人）' });
        return;
      }
    }

    let finalName = name.slice(0, 12);
    if (room.players.some(p => p.name === finalName)) finalName = `${finalName.slice(0, 9)}#${room.playerSeq}`;

    const newP = createPlayer({
      id: `p_${room.playerSeq++}`,
      name: finalName,
      sessionToken: token || randomToken(),
      socketId: socket.id,
      avatarColor: pickUnusedColor(room),
      isAI: false
    });
    room.players.push(newP);
    attachSocket(socket, room, newP);

    if (typeof ack === 'function') {
      ack({ ok: true, reconnected: false, roomCode: room.code, playerId: newP.id, sessionToken: newP.sessionToken, state: room.state });
    }
    broadcastLobbyState(room);
  });

  socket.on('toggleSoloBots', (payload = {}, ack) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.hostId !== info.playerId || room.state !== 'LOBBY') return;
    setSoloDebugBots(room, Boolean(payload.enabled));
    broadcastLobbyState(room);
    if (typeof ack === 'function') ack({ ok: true, soloDebugMode: room.soloDebugMode });
  });

  socket.on('updateRoomOptions', (payload = {}, ack) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.hostId !== info.playerId || room.state !== 'LOBBY') return;

    if (payload.rolePreference && ['RANDOM', 'AGENT', 'SABOTEUR'].includes(payload.rolePreference)) {
      room.rolePreference = payload.rolePreference;
    }
    if (typeof payload.saboteurCount === 'number') {
      room.saboteurCountSetting = clamp(Math.floor(payload.saboteurCount), 0, 2);
    }
    broadcastLobbyState(room);
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('startGame', (_payload, ack) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.hostId !== info.playerId) return;
    if (room.state !== 'LOBBY' && room.state !== 'FINAL_RESULT') return;
    const res = startNewMatch(room);
    if (typeof ack === 'function') ack(res);
  });

  socket.on('playerInput', (payload = {}) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.state !== 'PLAYING') return;
    const p = room.players.find(x => x.id === info.playerId);
    if (!p || p.isAI) return;
    p.inputX = clamp(Number(payload.dx) || 0, -1, 1);
    p.inputY = clamp(Number(payload.dy) || 0, -1, 1);
    if (typeof payload.aim === 'number' && !Number.isNaN(payload.aim)) {
      p.aimAngle = payload.aim;
    }
  });

  socket.on('playerAction', (payload = {}) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.state !== 'PLAYING') return;
    const p = room.players.find(x => x.id === info.playerId);
    if (!p || p.isAI) return;

    if (payload.type === 'shoot') {
      triggerPlayerShoot(room, p, payload.aim);
    } else if (payload.type === 'dash') {
      triggerPlayerDash(room, p);
    } else if (payload.type === 'interact') {
      triggerPlayerInteract(room, p);
    } else if (payload.type === 'report') {
      triggerReportBody(room, p);
    } else if (payload.type === 'sabotage') {
      triggerSabotage(room, p, payload.kind);
    } else if (payload.type === 'quickChat') {
      const qc = QUICK_CHATS[String(payload.key || '')];
      if (qc && !p.eliminated) {
        p.chatText = qc.text;
        p.chatTone = qc.tone;
        p.chatTimer = 3.2;
      }
    }
  });

  socket.on('meetingChat', (payload = {}) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.state !== 'MEETING') return;
    const p = room.players.find(x => x.id === info.playerId);
    if (!p || p.eliminated) return;
    addMeetingMessage(room, p, payload.text);
  });

  socket.on('submitMeetingVote', (payload = {}, ack) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.state !== 'MEETING') return;
    const p = room.players.find(x => x.id === info.playerId);
    if (!p || p.eliminated || p.escaped || p.meetingVote !== null) return;

    const target = String(payload.targetId || 'SKIP');
    if (target === 'SKIP') {
      p.meetingVote = 'SKIP';
    } else {
      const valid = room.players.some(x => x.id === target && !x.eliminated && !x.escaped);
      p.meetingVote = valid ? target : 'SKIP';
    }
    if (typeof ack === 'function') ack({ ok: true, vote: p.meetingVote });
    broadcastMeetingState(room);

    const aliveVoters = room.players.filter(x => !x.eliminated && !x.escaped);
    if (aliveVoters.every(x => x.meetingVote !== null)) {
      resolveMeetingVotes(room);
    }
  });

  socket.on('playAgain', (payload = {}, ack) => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    const room = rooms.get(info.roomCode);
    if (!room || room.state !== 'FINAL_RESULT' || room.hostId !== info.playerId) return;
    if (payload.backToLobby) {
      room.state = 'LOBBY';
      broadcastLobbyState(room);
      if (typeof ack === 'function') ack({ ok: true });
    } else {
      const res = startNewMatch(room);
      if (typeof ack === 'function') ack(res);
    }
  });

  socket.on('pingCheck', (ts, ack) => {
    if (typeof ack === 'function') ack(ts);
  });

  socket.on('leaveRoom', () => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    socketIndex.delete(socket.id);
    socket.leave(info.roomCode);
    const room = rooms.get(info.roomCode);
    if (!room) return;
    const p = room.players.find(x => x.id === info.playerId);
    if (p) detachPlayer(room, p);
  });

  socket.on('disconnect', () => {
    const info = socketIndex.get(socket.id);
    if (!info) return;
    socketIndex.delete(socket.id);
    const room = rooms.get(info.roomCode);
    if (!room) return;
    const p = room.players.find(x => x.id === info.playerId);
    if (!p) return;

    p.connected = false;
    p.socketId = null;
    p.inputX = 0;
    p.inputY = 0;
    if (room.state === 'LOBBY') broadcastLobbyState(room);

    p.disconnectTimer = setTimeout(() => {
      if (!p.connected) detachPlayer(room, p);
    }, RECONNECT_GRACE_MS);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`[Surface Teammates 2.0] 《表面队友：潮玩机甲工坊》服务端已启动: http://localhost:${PORT}`);
});
