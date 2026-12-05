# 咕咕机 · 网页编辑器 —— 运行镜像
# 构建：docker build -t guguji-editor-pro .
# 运行：docker run -d -p 8787:8787 -v "$PWD/data:/app/data" guguji-editor-pro

FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    MEMOBIRD_CONFIG=/app/data/config.json

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force

COPY server.js ./
COPY public ./public

# 配置持久化目录（挂载卷到这里）
RUN mkdir -p /app/data
VOLUME ["/app/data"]

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
