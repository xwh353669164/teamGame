/**
 * map.js
 * 《表面队友 2.0：潮玩机甲工坊大逃亡》
 * 1600 × 1120 (40 × 28 格，每格 40px) 亮色 3D 潮玩机甲工坊无缝大地图
 * 包含五大鲜明色彩主题车间、碰撞网格、动态激光门与联动开关、往复轨道电锯、
 * 双向彩虹传送管、全厂总电闸、工坊医疗站、中央玩具反应堆、紧急拍铃台、逃生舱门与刷怪闸门。
 */

const TILE_SIZE = 40;
const GRID_COLS = 40;
const GRID_ROWS = 28;
const WORLD_W = GRID_COLS * TILE_SIZE; // 1600
const WORLD_H = GRID_ROWS * TILE_SIZE; // 1120

// 角色糖果潮玩配色（纯外观，与好人/内鬼身份完全无关！）
const AVATAR_COLORS = [
  '#ff6b6b', // 草莓珊瑚红
  '#38bdf8', // 天空果冻蓝
  '#facc15', // 柠檬布丁黄
  '#a78bfa', // 芋泥幻彩紫
  '#34d399', // 薄荷汽水绿
  '#fb923c', // 蜜桃活力橙
  '#f472b6', // 樱花奶昔粉
  '#2dd4bf'  // 冰川青柠
];

// 局内 6 句灵魂快捷漫画喊话（电脑按 1~6 / 手机一键弹出，零打字成本即可沟通配合与互相甩锅）
const QUICK_CHATS = {
  '1': { text: '救命！快拉我一把！', tone: 'sos' },
  '2': { text: '帮我打怪掩护！', tone: 'coop' },
  '3': { text: '谁把灯关了？！', tone: 'sus' },
  '4': { text: '刚才谁塞的假电池？！', tone: 'sus' },
  '5': { text: '别信他，他是内鬼！', tone: 'accuse' },
  '6': { text: '我是好人，跟我搬核！', tone: 'coop' }
};

// 紧急会议快捷指控短语（手机端无需打字也能激烈辩论甩锅）
const MEETING_PHRASES = [
  { id: 'blackout_hit', label: '他在黑灯时偷袭我！' },
  { id: 'fake_core', label: '他刚才塞了假电池！' },
  { id: 'no_revive', label: '他见死不救太可疑！' },
  { id: 'gate_trap', label: '他故意松开激光门坑人！' },
  { id: 'vouch_good', label: '我担保他是真好人！' },
  { id: 'skip_now', label: '证据不足，先跳过！' }
];

// 五大主题车间区域定义（用于地图分色渲染、小地图标注、玩家位置播报）
const ZONES = [
  {
    id: 'POWER_BAY',
    name: '电磁动力车间',
    shortName: '动力区',
    x: 40, y: 40, w: 520, h: 440,
    floorTint: 'rgba(56, 189, 248, 0.14)',
    accent: '#0284c7',
    badgeBg: '#e0f2fe'
  },
  {
    id: 'GEAR_FOUNDRY',
    name: '齿轮装配车间',
    shortName: '齿轮区',
    x: 1040, y: 40, w: 520, h: 440,
    floorTint: 'rgba(251, 146, 60, 0.15)',
    accent: '#ea580c',
    badgeBg: '#ffedd5'
  },
  {
    id: 'BATTERY_VAULT',
    name: '储能补给舱',
    shortName: '补给舱',
    x: 40, y: 640, w: 520, h: 440,
    floorTint: 'rgba(52, 211, 153, 0.15)',
    accent: '#059669',
    badgeBg: '#d1fae5'
  },
  {
    id: 'MECH_HANGAR',
    name: '机甲发射台',
    shortName: '发射台',
    x: 1040, y: 640, w: 520, h: 440,
    floorTint: 'rgba(251, 113, 133, 0.14)',
    accent: '#e11d48',
    badgeBg: '#ffe4e6'
  },
  {
    id: 'HUB',
    name: '中央反应堆大厅',
    shortName: '中央厅',
    x: 560, y: 320, w: 480, h: 480,
    floorTint: 'rgba(250, 204, 21, 0.12)',
    accent: '#ca8a04',
    badgeBg: '#fef9c3'
  }
];

/**
 * 构建 40 × 28 静态地形网格：
 *  '#' = 3D 立体潮玩机械墙块（阻挡移动、子弹与视野阴影）
 *  '.' = 可行走明亮工坊地砖
 */
function buildWorkshopMap() {
  const grid = Array.from({ length: GRID_ROWS }, () => Array(GRID_COLS).fill('.'));

  const fillRect = (c1, r1, c2, r2, ch = '#') => {
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        if (r >= 0 && r < GRID_ROWS && c >= 0 && c < GRID_COLS) {
          grid[r][c] = ch;
        }
      }
    }
  };

  // 1. 外围四边厚实工坊外墙
  fillRect(0, 0, GRID_COLS - 1, 0, '#');
  fillRect(0, GRID_ROWS - 1, GRID_COLS - 1, GRID_ROWS - 1, '#');
  fillRect(0, 0, 0, GRID_ROWS - 1, '#');
  fillRect(GRID_COLS - 1, 0, GRID_COLS - 1, GRID_ROWS - 1, '#');

  // 2. 四大车间与中央大厅之间的隔断墙（留出 3~4 格超宽走廊便于激战与风筝拉扯）
  // 左竖隔墙 (col 13)：顶部留通口 r=3..5，中间大通口 r=12..15，底部留通口 r=21..23
  fillRect(13, 1, 13, 2, '#');
  fillRect(13, 6, 13, 11, '#');
  fillRect(13, 16, 13, 20, '#');
  fillRect(13, 24, 13, 26, '#');

  // 右竖隔墙 (col 26)：对称留通口
  fillRect(26, 1, 26, 2, '#');
  fillRect(26, 6, 26, 11, '#');
  fillRect(26, 16, 26, 20, '#');
  fillRect(26, 24, 26, 26, '#');

  // 左横隔墙 (row 13)：左右两侧宽通口 c=2..4、c=9..11
  fillRect(1, 13, 1, 13, '#');
  fillRect(5, 13, 8, 13, '#');
  fillRect(12, 13, 12, 13, '#');

  // 右横隔墙 (row 13)：对称留通口 c=28..30、c=35..37
  fillRect(27, 13, 27, 13, '#');
  fillRect(31, 13, 34, 13, '#');
  fillRect(38, 13, 38, 13, '#');

  // 中央大厅上下围栏 (row 6 与 row 21)，留出正中宽阔主通道 c=18..21
  fillRect(14, 6, 17, 6, '#');
  fillRect(22, 6, 25, 6, '#');
  fillRect(14, 21, 17, 21, '#');
  fillRect(22, 21, 25, 21, '#');

  // 3. 各车间内部掩体与战术积木块（提供掩体躲子弹 + 停电心理博弈拐角）
  // 西北·电磁动力车间：左侧小核心金库墙（col 5, r=1..4 & r=8..10，中间 r=5..7 是动态激光安全门！）
  fillRect(5, 1, 5, 4, '#');
  fillRect(5, 8, 5, 10, '#');
  // 动力车间右侧小工作台掩体
  fillRect(9, 4, 10, 5, '#');
  fillRect(9, 9, 10, 9, '#');

  // 东北·齿轮装配车间：两根机械立柱供绕电锯
  fillRect(29, 4, 30, 5, '#');
  fillRect(34, 8, 35, 9, '#');

  // 西南·储能补给舱：医疗站防护半墙
  fillRect(4, 17, 5, 18, '#');
  fillRect(9, 22, 10, 23, '#');

  // 东南·机甲发射台：总电闸掩体与发射柱
  fillRect(29, 18, 30, 19, '#');
  fillRect(34, 22, 35, 23, '#');

  // 顶部与底部外环战术小掩体
  fillRect(19, 2, 20, 3, '#');
  fillRect(19, 24, 20, 25, '#');

  // 4. 关键互动设施坐标（全部经过校验位于 '.' 安全地板上）
  const reactor = { x: 800, y: 560, radius: 46, interactRadius: 96 };
  const escapePod = { x: 800, y: 360, radius: 44 };
  const meetingBell = { x: 800, y: 740, radius: 24, interactRadius: 62 };

  // 西北激光安全门（平时通电红色激光栅栏挡住捷径，踩住联动开关立即关闭放行！）
  const laserGate = {
    id: 'gate_nw',
    x: 5 * TILE_SIZE,
    y: 5 * TILE_SIZE,
    w: TILE_SIZE,
    h: 3 * TILE_SIZE, // y: 200..320
    switchX: 300,
    switchY: 260,
    switchRadius: 28
  };

  // 全厂总电闸（停电破坏时需跑到此处按互动 1.5s 恢复全厂光明！）
  const powerSwitch = { x: 1460, y: 820, radius: 26, interactRadius: 66 };

  // 工坊医疗站（站在范围内持续回血，团队集结点）
  const medStation = { x: 260, y: 840, radius: 52 };

  // 双向彩虹传送管（西南补给舱 <-> 东北齿轮车间）
  const portals = [
    { id: 'portal_sw', x: 120, y: 980, radius: 24, color: '#22d3ee', label: 'A管' },
    { id: 'portal_ne', x: 1460, y: 120, radius: 24, color: '#f472b6', label: 'B管' }
  ];

  // 2 条往复巡逻玩具圆锯轨道（东北齿轮车间 + 底部走廊）
  const sawTracks = [
    { id: 'saw_ne', x1: 1120, y1: 300, x2: 1480, y2: 300, speed: 155, radius: 20, phase: 0 },
    { id: 'saw_south', x1: 600, y1: 920, x2: 1000, y2: 920, speed: 145, radius: 20, phase: 1.8 }
  ];

  // 8 个中央大厅玩家环绕出生点
  const playerSpawns = [
    { x: 670, y: 470 },
    { x: 930, y: 470 },
    { x: 670, y: 650 },
    { x: 930, y: 650 },
    { x: 630, y: 560 },
    { x: 970, y: 560 },
    { x: 740, y: 440 },
    { x: 860, y: 440 }
  ];

  // 8 个能量核心刷新点（分布在四个外围车间，鼓励全员分散探索 + 分工护送搬运）
  const coreSpawns = [
    { id: 'cs_nw_vault', zone: 'POWER_BAY', x: 110, y: 260 }, // 激光门后的高价值捷径核
    { id: 'cs_nw_top', zone: 'POWER_BAY', x: 340, y: 110 },
    { id: 'cs_ne_top', zone: 'GEAR_FOUNDRY', x: 1280, y: 120 },
    { id: 'cs_ne_low', zone: 'GEAR_FOUNDRY', x: 1440, y: 420 },
    { id: 'cs_sw_mid', zone: 'BATTERY_VAULT', x: 120, y: 740 },
    { id: 'cs_sw_bot', zone: 'BATTERY_VAULT', x: 320, y: 980 },
    { id: 'cs_se_top', zone: 'MECH_HANGAR', x: 1320, y: 680 },
    { id: 'cs_se_bot', zone: 'MECH_HANGAR', x: 1200, y: 980 }
  ];

  // 4 个外围机械怪刷新闸门（机械狂潮涌出处）
  const monsterVents = [
    { id: 'vent_nw', x: 120, y: 100 },
    { id: 'vent_ne', x: 1480, y: 220 },
    { id: 'vent_sw', x: 460, y: 1000 },
    { id: 'vent_se', x: 1480, y: 980 }
  ];

  // 4 个局内随机补给箱位置（回血包 / 超载射速 / 护盾）
  const supplySpots = [
    { x: 800, y: 220 },
    { x: 240, y: 420 },
    { x: 1300, y: 420 },
    { x: 800, y: 880 }
  ];

  return {
    tileSize: TILE_SIZE,
    cols: GRID_COLS,
    rows: GRID_ROWS,
    width: WORLD_W,
    height: WORLD_H,
    grid,
    zones: ZONES,
    reactor,
    escapePod,
    meetingBell,
    laserGate,
    powerSwitch,
    medStation,
    portals,
    sawTracks,
    playerSpawns,
    coreSpawns,
    monsterVents,
    supplySpots
  };
}

function getZoneNameAt(x, y) {
  for (const z of ZONES) {
    if (x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h) {
      return z.name;
    }
  }
  return '工坊通道';
}

module.exports = {
  TILE_SIZE,
  GRID_COLS,
  GRID_ROWS,
  WORLD_W,
  WORLD_H,
  AVATAR_COLORS,
  QUICK_CHATS,
  MEETING_PHRASES,
  ZONES,
  buildWorkshopMap,
  getZoneNameAt
};
