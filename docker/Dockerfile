# syntax=docker/dockerfile:1

# ---- Build: compile the panel and bundle the server ----
FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --ignore-scripts
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm run build

# ---- Runtime packages: native modules are compiled here, with the tools they need ----
FROM node:22-bookworm-slim AS deps
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --workspace @lootbunny/server

# ---- Runtime ----
FROM node:22-bookworm-slim
LABEL org.opencontainers.image.title="LootBunny" \
      org.opencontainers.image.source="https://github.com/DeLFuS77/LootBunny" \
      org.opencontainers.image.licenses="GPL-3.0-only"
ENV NODE_ENV=production \
    LOOTBUNNY_CONFIG=/config \
    PORT=8080 \
    DISPLAY=:1 \
    PUID=99 \
    PGID=100
# Firefox ESR from Debian: a regular browser build, which the stores let people sign in with.
# A small window manager keeps the keyboard focus on Firefox: without one the focus follows the
# pointer, and Firefox closes its right-click menu as soon as the pointer moves onto it.
RUN apt-get update \
 && apt-get install -y --no-install-recommends xvfb x11vnc tini iproute2 ca-certificates firefox-esr \
      matchbox-window-manager \
      fonts-liberation fonts-dejavu-core fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix
WORKDIR /app
COPY --from=deps /app/package.json ./
COPY --from=deps /app/node_modules node_modules
COPY --from=build /src/apps/server/dist apps/server/dist
COPY --from=build /src/apps/web/dist apps/web/dist
COPY LICENSE NOTICE ./
COPY docker/entrypoint.sh /entrypoint.sh
RUN sed -i 's/\r$//' /entrypoint.sh && chmod 755 /entrypoint.sh

VOLUME /config
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["tini", "--", "/entrypoint.sh"]
