FROM node:22-alpine
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY backend ./backend
COPY server ./server
COPY src/types.ts ./src/types.ts
COPY tsconfig.json ./tsconfig.json

ENV NODE_ENV=production
ENV PORT=8080

RUN chown -R node:node /app
USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/v1/system/health > /dev/null || exit 1

CMD ["npx", "tsx", "backend/src/server.ts"]
