FROM node:24-slim

WORKDIR /app

# Copy backend manifest & install dependencies
COPY backend/package*.json ./backend/
RUN cd backend && npm ci

# Copy admin-web manifest & build Admin Control Panel
COPY admin-web/package*.json ./admin-web/
RUN cd admin-web && npm ci
COPY admin-web ./admin-web
RUN cd admin-web && npm run build

# Copy landing portal, brand assets, and backend source
COPY infinityfree_htdocs/index.html ./infinityfree_htdocs/index.html
COPY assets/brand ./assets/brand
COPY backend ./backend
RUN cd backend && npm run build

ENV NODE_ENV=production
ENV PORT=4000
ENV DATABASE_PATH=/app/data/cafaas.sqlite

RUN mkdir -p /app/data
VOLUME ["/app/data"]

EXPOSE 4000
CMD ["node", "backend/dist/server.js"]
