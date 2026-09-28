# Stage 1: build frontend
FROM node:20-alpine AS frontend-builder
WORKDIR /frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: build backend + prune to prod deps
FROM node:20-alpine AS backend-builder
WORKDIR /app
# Native module build tools (needed for better-sqlite3)
RUN apk add --no-cache python3 make g++
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# Stage 3: run
FROM node:20-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
# Copy pruned node_modules (native modules already compiled for Alpine)
COPY --from=backend-builder /app/node_modules ./node_modules
COPY --from=backend-builder /app/dist ./dist
COPY --from=backend-builder /app/package.json ./package.json
COPY --from=frontend-builder /frontend/dist ./frontend/dist

EXPOSE 3000
CMD ["node", "dist/index.js"]
