FROM node:20-alpine

WORKDIR /app

# 优先使用国内镜像源加速依赖安装
COPY package*.json ./
RUN npm config set registry https://registry.npmmirror.com && npm install --omit=dev

COPY . .

ENV PORT=3000
EXPOSE 3000

CMD ["npm", "start"]
