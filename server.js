/**
 * server.js
 * 《表面队友》双模式统一权威服务端入口
 * - 主线模式 (默认命名空间 `/`)：5 关亮色 3D 潮玩合作闯关 + 脉冲打怪/搬核/激光门/电锯/救援 + 盲盒暗阵营猜忌与终局认亲
 * - 乱斗模式 (命名空间 `/workshop`)：1600×1120 潮玩机甲工坊大逃亡（停电手电筒偷袭 + 掉包假电池 + 拍铃对质投票）
 */

const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { attachCampaignNamespace } = require('./campaignEngine');
const { attachWorkshopNamespace } = require('./workshopEngine');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  transports: ['websocket', 'polling'],
  perMessageDeflate: false,
  pingInterval: 10000,
  pingTimeout: 20000
});

// 托管主线前端 (`/`) 与工坊乱斗模式前端 (`/workshop/`)
app.use(express.static(path.join(__dirname, 'public')));

const campaign = attachCampaignNamespace(io);
const workshop = attachWorkshopNamespace(io.of('/workshop'));

app.get('/healthz', (_req, res) => {
  res.status(200).json({
    ok: true,
    modes: ['campaign-5stage', 'workshop-v2'],
    campaignRooms: campaign.getRoomCount(),
    workshopRooms: workshop.getRoomCount()
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`[Surface Teammates] 双模式服务端已启动: http://localhost:${PORT} (主线: / | 机甲工坊: /workshop/)`);
});
