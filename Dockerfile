# The web app for production: built once, then served as static files by Caddy.
# Caddy's own configuration (the site address, HTTPS, the routes to the API and to storage)
# is mounted by the backend's docker-compose.prod.yml, so this image holds only the files.

# Stage 1: build. Node, the dependencies and the source stay in this stage.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# A production build talks to the real API at /api/v1 (the mock API is development only).
ENV VITE_USE_MOCKS=false
RUN npm run build

# Stage 2: serve. Only Caddy and the built files, about 60 MB.
FROM caddy:2-alpine
COPY --from=build /app/dist /srv
EXPOSE 80 443
