# The build runs on the computer's own processor, because its result is the same for all of them.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /game
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:22-alpine
WORKDIR /game
ENV NODE_ENV=production PORT=8080
COPY --from=build /game/package.json ./
COPY --from=build /game/node_modules ./node_modules
COPY --from=build /game/dist ./dist
COPY --from=build /game/dist-server ./dist-server
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=1s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/`).then(({ ok }) => process.exit(ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist-server/main.js"]
