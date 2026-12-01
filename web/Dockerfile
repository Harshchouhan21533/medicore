FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY web/package.json web/package.json
COPY api/package.json api/package.json
RUN npm ci --workspace=@medicore/web --include-workspace-root=false

FROM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY web/package.json web/package.json
COPY web web
RUN npm run build --workspace=@medicore/web

FROM node:22-alpine AS runner
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build /app/web/.next web/.next
COPY --from=build /app/web/public web/public
COPY --from=build /app/web/package.json web/package.json
COPY --from=build /app/web/next.config.ts web/next.config.ts
COPY --from=deps /app/node_modules node_modules
USER node
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "web", "-p", "3000"]
