FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json api/package.json
COPY web/package.json web/package.json
RUN npm ci --workspace=@medicore/api --include-workspace-root=false
COPY api api
RUN npm run build --workspace=@medicore/api

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json api/package.json
COPY --from=build /app/api/dist api/dist
COPY --from=build /app/api/db/migrations api/db/migrations
RUN npm ci --omit=dev --workspace=@medicore/api --include-workspace-root=false
USER node
EXPOSE 4000
CMD ["node", "api/dist/server.js"]
