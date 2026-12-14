/**
 * levels.js
 * 5 张 20x14 主题关卡矩阵、符号解析器、阵营/外观定义、4 大搅局道具与 7 类秘密副任务池
 * 符号图例：
 *   #=墙、.=地板、S=出生点、G=终点大门、A/B=双人联动踏板、T=定时尖刺、P=深渊/熔岩、
 *   Z=同心扫描圈、O=双向时空传送门、J=弹射蹦床、
 *   C=普通金币、1=红队水晶、2=蓝队水晶、M=烟雾弹、D=伪装卡、F=冰冻雷、R=疾风靴、K=王冠
 */

const GRID_COLS = 20;
const GRID_ROWS = 14;
const TILE_SIZE = 40;
const CANVAS_WIDTH = GRID_COLS * TILE_SIZE;   // 800
const CANVAS_HEIGHT = GRID_ROWS * TILE_SIZE; // 560

// 阵营定义（最多支持 3 个阵营：红 / 蓝 / 绿）
const TEAMS = {
  1: { id: 1, name: '绯红阵营', shortName: '红队', color: '#ff4d6d', bg: 'rgba(255, 77, 109, 0.18)' },
  2: { id: 2, name: '湛蓝阵营', shortName: '蓝队', color: '#38bdf8', bg: 'rgba(56, 189, 248, 0.18)' },
  3: { id: 3, name: '翡翠阵营', shortName: '绿队', color: '#34d399', bg: 'rgba(52, 211, 153, 0.18)' }
};

// 角色外观糖果色池（仅作外观区分，与真实阵营完全无关，严防看颜色猜阵营）
const AVATAR_COLORS = [
  '#fb923c', // 活力橙
  '#c084fc', // 幻影紫
  '#facc15', // 柠檬黄
  '#f472b6', // 樱花粉
  '#2dd4bf', // 薄荷青
  '#818cf8', // 星云靛
  '#a3e635', // 青柠绿
  '#f87171', // 珊瑚粉
  '#e879f9', // 霓虹洋红
  '#fcd34d'  // 奶油金
];

// 4 大搅局道具定义
const ITEM_TYPES = {
  SMOKE: {
    id: 'SMOKE',
    name: '烟雾弹',
    desc: '原地释放半径130px浓雾(4.5秒)，雾内全员匿名变灰球'
  },
  DISGUISE: {
    id: 'DISGUISE',
    name: '伪装卡',
    desc: '激活后下一次参与扫描圈时按相反阵营计入结果'
  },
  FREEZE: {
    id: 'FREEZE',
    name: '冰冻雷',
    desc: '引爆半径115px寒冰环，冻住周围其他玩家2.2秒无法移动'
  },
  TURBO: {
    id: 'TURBO',
    name: '疾风靴',
    desc: '4.5秒内移速暴涨+45%且免疫推搡击退，夺冠冲门神器'
  }
};

// 每关随机秘密副任务池（完成 +25 分）
const SIDE_QUESTS = [
  {
    id: 'PUSH_TWICE',
    title: '暗中使绊',
    desc: '本关内成功推搡任意玩家 2 次',
    target: 2,
    reward: 25
  },
  {
    id: 'LAST_GOAL',
    title: '压轴登场',
    desc: '成为本关最后一个进终点门的人（需至少2人进门）',
    target: 1,
    reward: 25
  },
  {
    id: 'COLLECT_COINS',
    title: '赏金猎人',
    desc: '本关累计拾取 4 枚金币或黄金宝箱',
    target: 4,
    reward: 25
  },
  {
    id: 'JOIN_SCAN',
    title: '挺身验明',
    desc: '本关参与触发 1 次同心扫描圈',
    target: 1,
    reward: 25
  },
  {
    id: 'NO_DEATH',
    title: '全身而退',
    desc: '本关全程不掉深渊/不踩尖刺且成功进门',
    target: 1,
    reward: 25
  },
  {
    id: 'USE_ITEM',
    title: '整蛊专家',
    desc: '本关成功捡取并使用任意 1 个搅局道具',
    target: 1,
    reward: 25
  },
  {
    id: 'HOLD_PLATE',
    title: '模范开门人',
    desc: '大门解锁瞬间正踩在 A 或 B 联动踏板上',
    target: 1,
    reward: 25
  }
];

// 5 张精确 20 × 14 主题关卡矩阵
const RAW_LEVELS = [
  {
    index: 0,
    number: 1,
    theme: 'ice',
    name: '破冰广场',
    subtitle: '踩住 A/B 双人踏板维持 2 秒解锁大门，第 25 秒天降黄金宝箱！',
    baseScanRequired: 2,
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
    theme: 'bridge',
    name: '罗生门独木桥',
    subtitle: '两侧窄木桥深渊环伺，小心背后的推搡与浓雾偷袭！',
    baseScanRequired: 2,
    rows: [
      '####################',
      '########GGGG########',
      '#A..C..........C..B#',
      '#...1..........2...#',
      '#PP..PPPPPPPPPP..PP#',
      '#PP..PP.M..M.PP..PP#',
      '#PP.....ZZZZ.....PP#',
      '#PP.....ZZZZ.....PP#',
      '#PP..PP.C..C.PP..PP#',
      '#PP..PPPPPPPPPP..PP#',
      '#...C..........C...#',
      '#......SSSSSS......#',
      '#......SSSSSS......#',
      '####################'
    ]
  },
  {
    index: 2,
    number: 3,
    theme: 'portal',
    name: '时空蹦床乐园',
    subtitle: '双向传送门瞬移全场、弹射蹦床飞跃突袭，冰冻雷与疾风靴初登场！',
    baseScanRequired: 2,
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
    theme: 'lava',
    name: '熔岩机关工坊',
    subtitle: '熔岩裂谷与尖刺迷阵交错，四大道具全齐，抢宝箱还是先开门？',
    baseScanRequired: 2,
    rows: [
      '####################',
      '########GGGG########',
      '#A.T...C....C...T.B#',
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
    theme: 'royal',
    name: '王冠大逃杀',
    subtitle: '终极决战！开局 10 秒刷高分王冠(+50分)，伪装卡与全员混战！',
    baseScanRequired: 3, // 若房间总人数为 3 人则服务端自动降为 2 人
    rows: [
      '####################',
      '########GGGG########',
      '#A.T....C..C....T.B#',
      '#.P#....####....#P.#',
      '#..T..M......M..T..#',
      '#..#..##....##..#..#',
      '#1.......K........2#',
      '#..C....ZZZZ....C..#',
      '#..#..##ZZZZ##..#..#',
      '#..T.....D......T..#',
      '#.P#..C......C..#P.#',
      '#.......SSSS.......#',
      '#.......SSSS.......#',
      '####################'
    ]
  }
];

/**
 * 根据对局总关数返回本局要游玩的关卡索引序列
 * - 3 关快速模式：第 1 关(破冰广场)、第 2 关(罗生门独木桥)、第 5 关(王冠大逃杀)
 * - 5 关完整派对模式：全部 5 大主题关卡按顺序体验
 */
function getLevelSequence(matchRounds = 5) {
  if (matchRounds === 3) return [0, 1, 4];
  return [0, 1, 2, 3, 4];
}

/**
 * 解析指定关卡矩阵为服务端模拟与客户端渲染所需的结构化数据
 * @param {number} rawIndex RAW_LEVELS 中的关卡索引 (0 ~ 4)
 * @param {number} teamCount 本局阵营数量 (2 或 3)
 * @param {number} playerCount 本局玩家总人数 (3 ~ 8)
 * @param {number} displayNumber 本局内展示的第几关 (1 ~ totalRounds)
 * @param {number} totalRounds 本局总关数 (3 或 5)
 */
function parseLevel(rawIndex, teamCount = 2, playerCount = 3, displayNumber = null, totalRounds = 5) {
  const raw = RAW_LEVELS[rawIndex];
  if (!raw) {
    throw new Error(`无效的关卡索引: ${rawIndex}`);
  }
  if (raw.rows.length !== GRID_ROWS) {
    throw new Error(`关卡 ${raw.name} 行数错误: 期望 ${GRID_ROWS}, 实际 ${raw.rows.length}`);
  }

  const grid = []; // 静态地形字符二维数组: '#', '.', 'S', 'G', 'A', 'B', 'T', 'P', 'Z', 'O', 'J'
  const walls = [];
  const spawns = [];
  const goals = [];
  const plateA = [];
  const plateB = [];
  const spikes = [];
  const pits = [];
  const scanTiles = [];
  const portals = [];
  const jumpPads = [];
  const safeFloors = []; // 供中期“空投黄金宝箱”随机挑选安全落点

  const coins = [];
  const crystals = [];
  const items = [];
  let crownSpawn = null;

  let entitySeq = 1;

  for (let r = 0; r < GRID_ROWS; r++) {
    const line = raw.rows[r];
    if (line.length !== GRID_COLS) {
      throw new Error(`关卡 ${raw.name} 第 ${r} 行列数错误: 期望 ${GRID_COLS}, 实际 ${line.length}`);
    }
    const gridRow = [];
    for (let c = 0; c < GRID_COLS; c++) {
      const ch = line[c];
      const cx = c * TILE_SIZE + TILE_SIZE / 2;
      const cy = r * TILE_SIZE + TILE_SIZE / 2;
      const tileInfo = { col: c, row: r, x: cx, y: cy };

      switch (ch) {
        case '#':
          gridRow.push('#');
          walls.push({ col: c, row: r, x: c * TILE_SIZE, y: r * TILE_SIZE, w: TILE_SIZE, h: TILE_SIZE });
          break;
        case 'S':
          gridRow.push('S');
          spawns.push(tileInfo);
          break;
        case 'G':
          gridRow.push('G');
          goals.push(tileInfo);
          break;
        case 'A':
          gridRow.push('A');
          plateA.push(tileInfo);
          break;
        case 'B':
          gridRow.push('B');
          plateB.push(tileInfo);
          break;
        case 'T':
          gridRow.push('T');
          spikes.push(tileInfo);
          break;
        case 'P':
          gridRow.push('P');
          pits.push(tileInfo);
          break;
        case 'Z':
          gridRow.push('Z');
          scanTiles.push(tileInfo);
          break;
        case 'O':
          gridRow.push('O');
          portals.push(tileInfo);
          break;
        case 'J':
          gridRow.push('J');
          jumpPads.push(tileInfo);
          break;
        case 'C':
          gridRow.push('.');
          coins.push({
            id: `coin_${rawIndex}_${entitySeq++}`,
            col: c,
            row: r,
            x: cx,
            y: cy,
            value: 10,
            isChest: false,
            collected: false
          });
          break;
        case '1':
        case '2':
          gridRow.push('.');
          crystals.push({
            id: `crystal_${rawIndex}_${entitySeq++}`,
            teamId: ch === '1' ? 1 : 2,
            col: c,
            row: r,
            x: cx,
            y: cy,
            collected: false
          });
          break;
        case 'M':
          gridRow.push('.');
          items.push({ id: `item_${rawIndex}_${entitySeq++}`, type: 'SMOKE', col: c, row: r, x: cx, y: cy, collected: false });
          break;
        case 'D':
          gridRow.push('.');
          items.push({ id: `item_${rawIndex}_${entitySeq++}`, type: 'DISGUISE', col: c, row: r, x: cx, y: cy, collected: false });
          break;
        case 'F':
          gridRow.push('.');
          items.push({ id: `item_${rawIndex}_${entitySeq++}`, type: 'FREEZE', col: c, row: r, x: cx, y: cy, collected: false });
          break;
        case 'R':
          gridRow.push('.');
          items.push({ id: `item_${rawIndex}_${entitySeq++}`, type: 'TURBO', col: c, row: r, x: cx, y: cy, collected: false });
          break;
        case 'K':
          gridRow.push('.');
          crownSpawn = { col: c, row: r, x: cx, y: cy };
          break;
        case '.':
        default:
          gridRow.push('.');
          if (r >= 2 && r <= 10 && c >= 2 && c <= 17) {
            safeFloors.push(tileInfo);
          }
          break;
      }
    }
    grid.push(gridRow);
  }

  // 若本局为 3 阵营模式，自动将距离地图中心最近的 1 枚普通金币升级为第 3 阵营暗标水晶
  if (teamCount >= 3 && coins.length > 0) {
    const centerX = CANVAS_WIDTH / 2;
    const centerY = CANVAS_HEIGHT / 2;
    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < coins.length; i++) {
      const dx = coins[i].x - centerX;
      const dy = coins[i].y - centerY;
      const distSq = dx * dx + dy * dy;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestIdx = i;
      }
    }
    const upgraded = coins.splice(bestIdx, 1)[0];
    crystals.push({
      id: `crystal_${rawIndex}_${entitySeq++}`,
      teamId: 3,
      col: upgraded.col,
      row: upgraded.row,
      x: upgraded.x,
      y: upgraded.y,
      collected: false
    });
  }

  let scanBounds = null;
  if (scanTiles.length > 0) {
    let minCol = Infinity, maxCol = -Infinity, minRow = Infinity, maxRow = -Infinity;
    for (const t of scanTiles) {
      if (t.col < minCol) minCol = t.col;
      if (t.col > maxCol) maxCol = t.col;
      if (t.row < minRow) minRow = t.row;
      if (t.row > maxRow) maxRow = t.row;
    }
    scanBounds = {
      x: minCol * TILE_SIZE,
      y: minRow * TILE_SIZE,
      w: (maxCol - minCol + 1) * TILE_SIZE,
      h: (maxRow - minRow + 1) * TILE_SIZE,
      cx: ((minCol + maxCol + 1) / 2) * TILE_SIZE,
      cy: ((minRow + maxRow + 1) / 2) * TILE_SIZE
    };
  }

  // 终局王冠关默认 3 人扫描，若房间仅 3 人则自动降为 2 人
  let scanRequired = raw.baseScanRequired;
  if (rawIndex === 4 && playerCount <= 3) {
    scanRequired = 2;
  }

  return {
    index: raw.index,
    theme: raw.theme,
    number: displayNumber || raw.number,
    totalRounds,
    name: raw.name,
    subtitle: raw.subtitle,
    scanRequired,
    grid,
    walls,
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
    crownSpawn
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
  ITEM_TYPES,
  SIDE_QUESTS,
  RAW_LEVELS,
  getLevelSequence,
  parseLevel
};
