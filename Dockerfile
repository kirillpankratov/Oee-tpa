# Образ прототипа OEE ТПА: сборка внутри контейнера, база — на томе.
# Запуск:  docker build -t oee-shift-app .
#          docker run -p 3000:3000 -v oee-db:/app/db oee-shift-app
# Решения мастера сохраняются в томе oee-db и не теряются между перезапусками.

FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json ./
RUN npm install

COPY . .
RUN npx prisma generate && npm run build

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

COPY --from=builder /app /app

EXPOSE 3000

# Перед стартом создаём/обновляем таблицу решений мастера в томе db/
CMD ["sh", "-c", "npx prisma db push --skip-generate --accept-data-loss && NODE_ENV=production node .next/standalone/server.js"]
