# Clip Editor in one image: the API, the built web app and FFmpeg.
# Build: docker build -t clip-editor .
# Run:   docker run -d -p 8080:8080 -v clip-editor:/data clip-editor
#        NVIDIA: add --gpus all    Intel or AMD: add --device /dev/dri

# 1. Compile the shared package, the server and the web app.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/desktop/package.json apps/desktop/
# The scripts of the Windows app's packages would download Electron.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/server apps/server
COPY apps/web apps/web
RUN npm run build && find apps/web/dist -name '*.map' -delete

# 2. The server's production dependencies only.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/desktop/package.json apps/desktop/
# Some packages land in the workspaces' own node_modules rather than the root one; both are copied below.
RUN npm ci --omit=dev --workspace @clip-editor/shared --workspace @clip-editor/server --ignore-scripts --no-audit --no-fund \
	&& mkdir -p apps/server/node_modules packages/shared/node_modules

# 3. Runtime: an FFmpeg build with every encoder used here (H.266 too) and the drivers for Intel and AMD. NVIDIA's come from the host.
FROM lscr.io/linuxserver/ffmpeg:9.1-cli-ls96
# Node from the official image; the server needs nothing else of it.
COPY --from=node:22-bookworm-slim /usr/local/bin/node /usr/local/bin/node

WORKDIR /app
COPY --from=deps /app/package.json ./
COPY --from=deps /app/node_modules node_modules
COPY --from=deps /app/packages/shared/node_modules packages/shared/node_modules
COPY --from=deps /app/apps/server/node_modules apps/server/node_modules
COPY --from=build /app/packages/shared/package.json packages/shared/
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/server/package.json apps/server/
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/web/dist apps/web/dist

ENV NODE_ENV=production \
	PORT=8080 \
	DATA_DIR=/data \
	WEB_ROOT=/app/apps/web/dist \
	FFMPEG_PATH=/usr/local/bin/ffmpeg

# settings.json, and the clips being worked on.
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
	CMD ["/usr/local/bin/node", "-e", "fetch('http://localhost:8080/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# The base image's own entry point runs ffmpeg.
ENTRYPOINT ["/usr/local/bin/node"]
CMD ["apps/server/dist/index.js"]
