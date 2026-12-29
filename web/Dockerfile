FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# The postinstall script copies the MediaPipe WASM runtime into public/.
COPY scripts ./scripts
RUN npm ci
COPY . .
# Rewrites are resolved at build time, so the API address must be known here.
ARG API_URL=http://server:8000
ENV API_URL=$API_URL
RUN STANDALONE=1 npm run build && sh scripts/standalone.sh /srv/web

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
# Docker sets HOSTNAME to the container's id, and Next would listen on that address alone.
ENV HOSTNAME=0.0.0.0
# Next writes its caches under .next.
COPY --from=build --chown=node:node /srv/web ./
USER node
EXPOSE 3000
CMD ["node", "server.js"]
