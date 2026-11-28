# ── 建置環境 ─────────────────────────────────────────────
# better-sqlite3 是原生模組，需要 Node 20/22 對應的預編譯二進位
FROM node:22-slim

# 原生模組編譯工具（better-sqlite3 若無預編譯檔時需用到）
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 make g++ ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 先只複製 package 檔，充分利用 Docker layer 快取
COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev

# 複製程式碼
COPY server ./server
COPY public ./public
COPY scripts ./scripts

# 資料目錄（實際資料由平台持久捲碟掛載至此）
RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV PORT=8080
ENV DB_PATH=/app/data/school-visitor.db
ENV HOST=0.0.0.0

EXPOSE 8080

# 健康檢查
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/public/info').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]
