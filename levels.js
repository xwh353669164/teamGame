/**
 * levels.js
 * 《表面队友》5 大亮色 3D 潮玩合作闯关地图、机关配置、暗阵营与道具/副任务池
 *
 * 每张地图保持精准 20 × 14 网格（800 × 560 逻辑坐标，每格 40px），确保跨端一眼全局博弈与零遮挡适配：
 *   # = 3D 亮彩潮玩机械墙块      . = 明亮积木地板
 *   S = 出生区                   G = 终点传送大门（需完成本关合作解锁条件）
 *   A / B = 双人联动踏板         T = 定时弹出尖刺
 *   P = 深渊 / 熔岩裂谷          Z = 同心扫描阵（验明敌友）
 *   O = 双向彩虹传送门           J = 弹射蹦床（腾空飞跃深渊/电锯/尖刺）
 *   C = 金币 (+10)               1 / 2 = 红/蓝暗标水晶（己方金光+30 / 敌方毒晶-10）
 *   M = 烟雾弹  D = 伪装卡       F = 冰冻雷  R = 疾风靴
 *   E = 能量电池核心（扛起运至中央充电桩解锁/充能，扛核时无法开枪，需队友火力掩护！）
 *   K = 终极王冠 (+50)
 *
 * 此外每关额外配备专属合作动作机关（机械怪潮、轨道玩具电锯、激光安全门开关），让 5 关层层递进绝不单调！
 */

const GRID_COLS = 20;
const GRID_ROWS = 14;
const TILE_SIZE = 40;
const CANVAS_WIDTH = GRID_COLS * TILE_SIZE;   // 800
const CANVAS_HEIGHT = GRID_ROWS * TILE_SIZE; // 560

// 暗阵营定义（最多支持 3 阵营：绯红 / 湛蓝 / 翡翠）
const TEAMS = {
  1: { id: 1, name: '绯红阵营', shortName: '红队', color: '#ff4d6d', bg: 'rgba(255, 77, 109, 0.18)' },
  2: { id: 2, name: '湛蓝阵营', shortName: '蓝队', color: '#0284c7', bg: 'rgba(2, 132, 199, 0.18)' },
  3: { id: 3, name: '翡翠阵营', shortName: '绿队', color: '#059669', bg: 'rgba(5, 150, 105, 0.18)' }
};

// 角色糖果潮玩外观色（与真实阵营完全随机脱钩，防看色识人）
const AVATAR_COLORS = [
  '#fb923c', // 蜜桃活力橙
  '#a78bfa', // 芋泥幻彩紫
  '#facc15', // 柠檬布丁黄
  '#f472b6', // 樱花奶昔粉
  '#2dd4bf', // 薄荷汽水青
  '#60a5fa', // 天空果冻蓝
  '#a3e635', // 青柠苏打绿
  '#f87171', // 草莓珊瑚红
  '#e879f9', // 霓虹洋红
  '#fcd34d'  // 奶油焦糖金
];

// 局内 6 句合作 + 猜忌快捷漫画喊话（按 1~6 或手机点选）
const QUICK_CHATS = {
  '1': { text: '救命！快拉我一把！', tone: 'sos' },
  '2': { text: '帮我打怪/踩踏板！', tone: 'coop' },
  '3': { text: '来扫描圈验身份！', tone: 'sus' },
  '4': { text: '谁刚抢我金光水晶？！', tone: 'sus' },
  '5': { text: '刚才谁推我/松开关？！', tone: 'accuse' },
  '6': { text: '大门开了快冲！', tone: 'coop' }
};

// 4 大搅局道具
const ITEM_TYPES = {
  SMOKE: { id: 'SMOKE', name: '烟雾弹', desc: '释放半径130px浓雾(4.5s)，雾内全员匿名变灰球' },
  DISGUISE: { id: 'DISGUISE', name: '伪装卡', desc: '下次参与扫描圈时按相反阵营计入结果' },
  FREEZE: { id: 'FREEZE', name: '冰冻雷', desc: '冻住周围其他玩家与机械怪2.2s，可震落王冠' },
  TURBO: { id: 'TURBO', name: '疾风靴', desc: '4.5s移速+45%且免疫推搡击退，护核冲门神器' }
};

// 秘密副任务池（每关每人随机 1 个，完成后 +25 分，行动意图更难猜！）
const SIDE_QUESTS = [
  { id: 'PUSH_TWICE', title: '暗中使绊', desc: '本关内成功推搡任意玩家 2 次', target: 2, reward: 25 },
  { id: 'LAST_GOAL', title: '压轴登场', desc: '成为本关最后一个进终点门的人（需≥2人进门）', target: 1, reward: 25 },
  { id: 'COLLECT_COINS', title: '赏金猎人', desc: '本关累计拾取 4 枚金币或黄金宝箱', target: 4, reward: 25 },
  { id: 'JOIN_SCAN', title: '挺身验明', desc: '本关参与触发 1 次同心扫描圈', target: 1, reward: 25 },
  { id: 'NO_DEATH', title: '全身而退', desc: '本关全程不倒地且成功进终点门', target: 1, reward: 25 },
  { id: 'KILL_BOTS', title: '机甲拆迁队', desc: '本关用脉冲枪击毁 2 台机械怪', target: 2, reward: 25 },
  { id: 'HOLD_PLATE', title: '模范开门人', desc: '协助解锁本关大门（踩住A/B踏板或交付能源核）', target: 1, reward: 25 }
];

// 5 张层层递进的亮色 3D 潮玩合作闯关地图
const RAW_LEVELS = [
  {
    index: 0,
    number: 1,
    theme: 'workshop',
    name: '潮玩破冰工坊',
    subtitle: '联手脉冲射击清扫发条蜘蛛，2人同踩 A+B 踏板 2 秒解锁终点门！',
    unlockMode: 'PLATES', // A+B 双人联动维持 2.0s 解锁
    baseScanRequired: 2,
    monsterSpawns: [
      { x: 260, y: 100, type: 'SPIDER' },
      { x: 540, y: 100, type: 'SPIDER' }
    ],
    maxMonsters: 3,
    sawTracks: [],
    laserGate: null,
    coreSocket: null,
    rows: [
      '####################',
      '########GGGG########',
      '#...C..........C...#',
      '#..###..T..T..###..#',
      '#A.#...1....2...#.B#',
      '#..T....ZZZZ....T..#',
      '#..#....ZZZZ....#..#',
      '#..###........###..#',
      '#....C...M....C....#',
      '#..#............#..#',
      '#..#..C......C..#..#',
      '#.......SSSS.......#',
      '#.......SSSS.......#',
      '####################'
    ]
  },
  {
    index: 1,
    number: 2,
    theme: 'sawbridge',
    name: '电锯独木桥',
    subtitle: '两侧窄木桥与往复玩具电锯夹击！小心背后推搡，也别让队友掉坑团灭！',
    unlockMode: 'PLATES',
    baseScanRequired: 2,
    monsterSpawns: [
      { x: 320, y: 100, type: 'SPIDER' },
      { x: 480, y: 420, type: 'TURRET' }
    ],
    maxMonsters: 3,
    sawTracks: [
      { id: 's2_top', x1: 200, y1: 140, x2: 600, y2: 140, speed: 125, phase: 0 }
    ],
    laserGate: null,
    coreSocket: null,
    rows: [
      '####################',
      '########GGGG########',
      '#A..C..........C..B#',
      '#...1..........2...#',
      '#PP..PPPPPPPPPP..PP#',
      '#PP..PP.M..F.PP..PP#',
      '#PP.....ZZZZ.....PP#',
      '#PP.....ZZZZ.....PP#',
      '#PP..PP.C..C.PP..PP#',
      '#PP..PPPPPPPPPP..PP#',
      '#...C....R.....C...#',
      '#......SSSSSS......#',
      '#......SSSSSS......#',
      '####################'
    ]
  },
  {
    index: 2,
    number: 3,
    theme: 'laserpark',
    name: '激光传送乐园',
    subtitle: '踩住黄色开关关闭激光门掩护队友！善用彩虹传送门、弹射蹦床与冰冻/疾风道具！',
    unlockMode: 'PLATES',
    baseScanRequired: 2,
    monsterSpawns: [
      { x: 260, y: 260, type: 'ROLLER' },
      { x: 540, y: 260, type: 'TURRET' }
    ],
    maxMonsters: 4,
    sawTracks: [
      { id: 's3_mid', x1: 240, y1: 380, x2: 560, y2: 380, speed: 135, phase: 1.2 }
    ],
    // 左侧激光门挡住 A 踏板快捷通道，踩住 (220, 140) 黄色开关即可关闭激光放行！
    laserGate: {
      x: 120, y: 80, w: 40, h: 80,
      switchX: 260, switchY: 140, switchRadius: 22
    },
    coreSocket: null,
    rows: [
      '####################',
      '########GGGG########',
      '#A..C..........C..B#',
      '#.##..J.T..T.J..##.#',
      '#O.....1....2.....F#',
      '#..##...ZZZZ...##..#',
      '#..C....ZZZZ....C..#',
      '#..##....R.....##..#',
      '#M..J..........J..O#',
      '#..###..C..C..###..#',
      '#.......D..........#',
      '#.......SSSS.......#',
      '#.......SSSS.......#',
      '####################'
    ]
  },
  {
    index: 3,
    number: 4,
    theme: 'mechfoundry',
    name: '熔岩搬核工坊',
    subtitle: '高能合作关！齐心击退机械怪潮，将 2 颗能源核心(E)扛进中央充电桩解锁逃生大门！',
    unlockMode: 'CORES', // 需要合力搬运 2 颗能源核心入中央反应堆即可永久解锁大门！
    coresRequired: 2,
    baseScanRequired: 2,
    monsterSpawns: [
      { x: 220, y: 100, type: 'SPIDER' },
      { x: 580, y: 100, type: 'ROLLER' },
      { x: 400, y: 140, type: 'TURRET' }
    ],
    maxMonsters: 5,
    sawTracks: [
      { id: 's4_top', x1: 240, y1: 100, x2: 560, y2: 100, speed: 140, phase: 0.6 }
    ],
    laserGate: null,
    coreSocket: { x: 400, y: 180, radius: 28 },
    rows: [
      '####################',
      '########GGGG########',
      '#E.T...C....C...T.E#',
      '#..#..PPP..PPP..#..#',
      '#..1...J....J...2..#',
      '#PP#....ZZZZ....#PP#',
      '#PP.F...ZZZZ...R.PP#',
      '#PP#..T......T..#PP#',
      '#..C...#M..D#...C..#',
      '#..###........###..#',
      '#O....C......C....O#',
      '#.......SSSS.......#',
      '#.......SSSS.......#',
      '####################'
    ]
  },
  {
    index: 4,
    number: 5,
    theme: 'royalarena',
    name: '终极王冠大逃杀',
    subtitle: '决战！开局 8 秒中央刷 +50 分王冠，清扫冲锋机甲、踩 A+B 开门并携冠冲线！',
    unlockMode: 'PLATES',
    baseScanRequired: 3, // 3人局自动降为2
    monsterSpawns: [
      { x: 220, y: 180, type: 'ROLLER' },
      { x: 580, y: 180, type: 'SPIDER' },
      { x: 400, y: 220, type: 'TURRET' }
    ],
    maxMonsters: 5,
    sawTracks: [
      { id: 's5_low', x1: 240, y1: 420, x2: 560, y2: 420, speed: 145, phase: 0 }
    ],
    laserGate: null,
    coreSocket: null,
    rows: [
      '####################',
      '########GGGG########',
      '#A.T....C..C....T.B#',
      '#.P#....####....#P.#',
      '#..T..F......R..T..#',
      '#..#..##....##..#..#',
      '#1.......K........2#',
      '#..C....ZZZZ....C..#',
      '#..#..##ZZZZ##..#..#',
      '#..T.....D......T..#',
      '#.P#..C..M...C..#P.#',
      '#.......SSSS.......#',
      '#.......SSSS.......#',
      '####################'
    ]
  }
];

function getLevelSequence(matchRounds = 5) {
  if (matchRounds === 3) return [0, 3, 4]; // 3关精华：破冰工坊 -> 熔岩搬核工坊 -> 王冠大逃杀
  return [0, 1, 2, 3, 4];
}

function parseLevel(rawIndex, teamCount = 2, playerCount = 3, displayNumber = null, totalRounds = 5) {
  const raw = RAW_LEVELS[rawIndex];
  if (!raw) throw new Error(`无效关卡索引: ${rawIndex}`);

  const grid = [];
  const spawns = [];
  const goals = [];
  const plateA = [];
  const plateB = [];
  const spikes = [];
  const pits = [];
  const scanTiles = [];
  const portals = [];
  const jumpPads = [];
  const safeFloors = [];

  const coins = [];
  const crystals = [];
  const items = [];
  const cores = [];
  let crownSpawn = null;
  let seq = 1;

  for (let r = 0; r < GRID_ROWS; r++) {
    const line = raw.rows[r];
    if (line.length !== GRID_COLS) throw new Error(`${raw.name} 第${r}行长度错误`);
    const rowArr = [];
    for (let c = 0; c < GRID_COLS; c++) {
      const ch = line[c];
      const cx = c * TILE_SIZE + TILE_SIZE / 2;
      const cy = r * TILE_SIZE + TILE_SIZE / 2;
      const tile = { col: c, row: r, x: cx, y: cy };

      switch (ch) {
        case '#': rowArr.push('#'); break;
        case 'S': rowArr.push('S'); spawns.push(tile); break;
        case 'G': rowArr.push('G'); goals.push(tile); break;
        case 'A': rowArr.push('A'); plateA.push(tile); break;
        case 'B': rowArr.push('B'); plateB.push(tile); break;
        case 'T': rowArr.push('T'); spikes.push(tile); break;
        case 'P': rowArr.push('P'); pits.push(tile); break;
        case 'Z': rowArr.push('Z'); scanTiles.push(tile); break;
        case 'O': rowArr.push('O'); portals.push(tile); break;
        case 'J': rowArr.push('J'); jumpPads.push(tile); break;
        case 'C':
          rowArr.push('.');
          coins.push({ id: `coin_${rawIndex}_${seq++}`, col: c, row: r, x: cx, y: cy, value: 10, isChest: false, collected: false });
          break;
        case '1':
        case '2':
          rowArr.push('.');
          crystals.push({ id: `cr_${rawIndex}_${seq++}`, teamId: ch === '1' ? 1 : 2, col: c, row: r, x: cx, y: cy, collected: false });
          break;
        case 'M': rowArr.push('.'); items.push({ id: `it_${rawIndex}_${seq++}`, type: 'SMOKE', col: c, row: r, x: cx, y: cy, collected: false }); break;
        case 'D': rowArr.push('.'); items.push({ id: `it_${rawIndex}_${seq++}`, type: 'DISGUISE', col: c, row: r, x: cx, y: cy, collected: false }); break;
        case 'F': rowArr.push('.'); items.push({ id: `it_${rawIndex}_${seq++}`, type: 'FREEZE', col: c, row: r, x: cx, y: cy, collected: false }); break;
        case 'R': rowArr.push('.'); items.push({ id: `it_${rawIndex}_${seq++}`, type: 'TURBO', col: c, row: r, x: cx, y: cy, collected: false }); break;
        case 'E':
          rowArr.push('.');
          cores.push({ id: `core_${rawIndex}_${seq++}`, x: cx, y: cy, spawnX: cx, spawnY: cy, carrierId: null, delivered: false });
          break;
        case 'K':
          rowArr.push('.');
          crownSpawn = { col: c, row: r, x: cx, y: cy };
          break;
        default:
          rowArr.push('.');
          if (r >= 2 && r <= 10 && c >= 2 && c <= 17) safeFloors.push(tile);
          break;
      }
    }
    grid.push(rowArr);
  }

  // 3 阵营时升级居中 1 枚金币为第 3 阵营暗标水晶
  if (teamCount >= 3 && coins.length > 0) {
    let bestIdx = 0, bestD = Infinity;
    coins.forEach((cn, idx) => {
      const d = Math.hypot(cn.x - CANVAS_WIDTH / 2, cn.y - CANVAS_HEIGHT / 2);
      if (d < bestD) { bestD = d; bestIdx = idx; }
    });
    const up = coins.splice(bestIdx, 1)[0];
    crystals.push({ id: `cr_${rawIndex}_${seq++}`, teamId: 3, col: up.col, row: up.row, x: up.x, y: up.y, collected: false });
  }

  let scanBounds = null;
  if (scanTiles.length > 0) {
    let minC = 99, maxC = -1, minR = 99, maxR = -1;
    for (const t of scanTiles) {
      minC = Math.min(minC, t.col); maxC = Math.max(maxC, t.col);
      minR = Math.min(minR, t.row); maxR = Math.max(maxR, t.row);
    }
    scanBounds = {
      x: minC * TILE_SIZE, y: minR * TILE_SIZE,
      w: (maxC - minC + 1) * TILE_SIZE, h: (maxR - minR + 1) * TILE_SIZE,
      cx: ((minC + maxC + 1) / 2) * TILE_SIZE, cy: ((minR + maxR + 1) / 2) * TILE_SIZE
    };
  }

  let scanRequired = raw.baseScanRequired;
  if (rawIndex === 4 && playerCount <= 3) scanRequired = 2;

  return {
    index: raw.index,
    theme: raw.theme,
    number: displayNumber !== null ? displayNumber : raw.number,
    totalRounds,
    name: raw.name,
    subtitle: raw.subtitle,
    unlockMode: raw.unlockMode || 'PLATES',
    coresRequired: raw.coresRequired || 0,
    scanRequired,
    grid,
    spawns,
    goals,
    plateA,
    plateB,
    spikes,
    pits,
    scanTiles,
    scanBounds,
    portals,
    jumpPads,
    safeFloors,
    coins,
    crystals,
    items,
    cores,
    crownSpawn,
    monsterSpawns: raw.monsterSpawns || [],
    maxMonsters: raw.maxMonsters || 3,
    sawTracks: raw.sawTracks || [],
    laserGate: raw.laserGate ? { ...raw.laserGate } : null,
    coreSocket: raw.coreSocket ? { ...raw.coreSocket } : null
  };
}

module.exports = {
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
};
