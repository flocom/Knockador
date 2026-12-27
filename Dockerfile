# Image pour serveur ARM 64 bits uniquement (linux/arm64).
FROM --platform=linux/arm64 node:24-alpine
WORKDIR /app
COPY package.json ./
COPY launcher ./launcher
COPY src ./src
COPY public ./public
# Un volume neuf reprend ce propriétaire : aucune permission à régler sur le serveur.
RUN test "$(uname -m)" = aarch64 && mkdir -m 700 /data && chown node:node /data
USER node
ENV NODE_ENV=production DATA_DIR=/data HOST=0.0.0.0 PORT=8790
VOLUME /data
EXPOSE 8790
CMD ["node", "launcher/launcher.mjs"]
