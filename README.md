# 《表面队友》(Surface Teammates)

🌐 **在线公网联机地址**：[https://surface-teammates.onrender.com](https://surface-teammates.onrender.com)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/xwh353669164/teamGame)

一款**即开即玩、手机与电脑跨端同服联机、零外部美术/音频素材、可直接免费部署到 Render** 的 2D 俯视角多人暗阵营社交推理闯关游戏。

## ✨ 核心特色
- **绝对权威防泄密服务端**：按 Socket 单独裁剪（Per-Socket Projection），结算前绝不下发他人 `teamId`、己方阵营人数、敌方水晶归属或他人秘密任务；浓雾内服务端直接抹除昵称与外观防作弊。
- **强制共生 × 暗中博弈**：双人同踩 `A + B` 踏板解锁大门；过关人数不足半数触发**团灭清零惩罚**；同心扫描圈验人、烟雾弹匿名、伪装卡反色、第 3 关高分王冠争夺与推搡击退。
- **跨端即开即玩 + 单人调试 AI**：电脑 `WASD + Space + E` 与手机横/竖屏 `360° 虚拟摇杆 + 冷却扇形技能键` 自适应零遮挡；大厅内置**“单人调试快捷试玩（自动补齐 2 个 AI）”**（真人和朋友开房默认关闭）。

## 🚀 本地运行

```bash
npm install
npm start
```

启动后浏览器访问：`http://localhost:3000`
- **单人体验手感**：点击首页【🤖 单人调试快捷试玩（自动补齐 2 个 AI）】即可直接开局。
- **本地多标签页测试**：在同一浏览器打开 3 个标签页访问 `http://localhost:3000`，1 号创建多人房间，2、3 号输入 6 位房间号加入即可体验完整 3 人（2v1）暗阵营对局。

## ☁️ GitHub + Render 免费一键部署步骤

本项目已内置 [`render.yaml`](./render.yaml) 与 `.gitignore`，零构建步骤，开箱适配 Render 免费套餐：

1. **推送代码到 GitHub**
   ```bash
   git init
   git add .
   git commit -m "feat: Surface Teammates 2D multiplayer game"
   git branch -M main
   git remote add origin https://github.com/xwh353669164/teamGame.git
   git push -u origin main
   ```
2. **在 Render 创建免费 Web Service**
   - 登录 [Render Dashboard](https://dashboard.render.com/)，点击 **New +** -> **Web Service**（或选择 **Blueprint** 自动识别 `render.yaml`）。
   - 连接刚推送的 `surface-teammates` GitHub 仓库。
   - 若手动填写配置：
     - **Runtime**: `Node`
     - **Build Command**: `npm install`
     - **Start Command**: `npm start`
     - **Instance Type**: `Free`
   - 点击 **Deploy Web Service**，约 1 分钟后即可获得 `https://xxx.onrender.com` 公网联机地址，电脑和手机打开链接输入同一房间号即可同服游玩！
