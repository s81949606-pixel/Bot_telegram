# Универсальный Docker-образ (Fly.io, Koyeb, Railway, VPS)
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

# Сначала только манифесты — кеширует npm ci при изменениях кода
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

# Порт приходит из env PORT; 3000 — дефолт для локального запуска
EXPOSE 3000

CMD ["node", "server.js"]
