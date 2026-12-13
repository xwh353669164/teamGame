/**
 * levels.js
 * 3 张 20x14 预设关卡矩阵、符号解析器、阵营/外观定义与秘密副任务池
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

// 角色外观糖果色池（仅作外观区分，与真实阵营完全无关，防止看颜色猜阵营）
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

// 道具定义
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
    desc: '本关累计拾取 4 枚普通金币',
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
  }
];

// 3 张精确 20 × 14 预设关卡矩阵
const RAW_LEVELS = [
  {
    index: 0,
    number: 1,
    name: '破冰广场',
    subtitle: '踩住 A/B 双人踏板开启大门，利用中央扫描圈试探敌友！',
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
    name: '罗生门独木桥',
    subtitle: '两侧窄桥深渊环伺，小心背后的推搡与烟雾掩护！',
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
    name: '王冠大逃杀',
    subtitle: '开局 5 秒刷新高分王冠(+50分)，伪装卡登场，决战时刻！',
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
 * 解析指定关卡矩阵为服务端模拟与客户端渲染所需的结构化数据
 * @param {number} levelIndex 关卡索引 (0 ~ 2)
 * @param {number} teamCount 本局阵营数量 (2 或 3)
 * @param {number} playerCount 本局玩家总人数 (3 ~ 8)
 */
function parseLevel(levelIndex, teamCount = 2, playerCount = 3) {
  const raw = RAW_LEVELS[levelIndex];
  if (!raw) {
    throw new Error(`无效的关卡索引: ${levelIndex}`);
  }
  if (raw.rows.length !== GRID_ROWS) {
    throw new Error(`关卡 ${raw.name} 行数错误: 期望 ${GRID_ROWS}, 实际 ${raw.rows.length}`);
  }

  const grid = []; // 静态地形字符二维数组: '#', '.', 'S', 'G', 'A', 'B', 'T', 'P', 'Z'
  const walls = [];
  const spawns = [];
  const goals = [];
  const plateA = [];
  const plateB = [];
  const spikes = [];
  const pits = [];
  const scanTiles = [];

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
        case 'C':
          gridRow.push('.');
          coins.push({
            id: `coin_${levelIndex}_${entitySeq++}`,
            col: c,
            row: r,
            x: cx,
            y: cy,
            collected: false
          });
          break;
        case '1':
        case '2':
          gridRow.push('.');
          crystals.push({
            id: `crystal_${levelIndex}_${entitySeq++}`,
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
          items.push({
            id: `item_${levelIndex}_${entitySeq++}`,
            type: 'SMOKE',
            col: c,
            row: r,
            x: cx,
            y: cy,
            collected: false
          });
          break;
        case 'D':
          gridRow.push('.');
          items.push({
            id: `item_${levelIndex}_${entitySeq++}`,
            type: 'DISGUISE',
            col: c,
            row: r,
            x: cx,
            y: cy,
            collected: false
          });
          break;
        case 'K':
          gridRow.push('.');
          crownSpawn = { col: c, row: r, x: cx, y: cy };
          break;
        case '.':
        default:
          gridRow.push('.');
          break;
      }
    }
    grid.push(gridRow);
  }

  // 若本局为 3 阵营模式，自动将距离地图中心 (400, 280) 最近的 1 枚普通金币升级为第 3 阵营暗标水晶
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
      id: `crystal_${levelIndex}_${entitySeq++}`,
      teamId: 3,
      col: upgraded.col,
      row: upgraded.row,
      x: upgraded.x,
      y: upgraded.y,
      collected: false
    });
  }

  // 计算扫描圈包围盒（方便前端绘制与 AI 寻路定位）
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

  // 第 3 关需要 3 人，若房间仅 3 人则自动降为 2 人
  let scanRequired = raw.baseScanRequired;
  if (levelIndex === 2 && playerCount <= 3) {
    scanRequired = 2;
  }

  return {
    index: raw.index,
    number: raw.number,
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
  parseLevel
};
