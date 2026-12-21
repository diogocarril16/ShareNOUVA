# ✦ ShareNOUVA — imagem de produção (sem dependências npm)
FROM node:24-alpine

LABEL org.opencontainers.image.title="ShareNOUVA" \
      org.opencontainers.image.description="Partilha de ficheiros em rede, segura e bonita — tema supernova" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.source="https://github.com/diogocarril16/sharenouva"

ENV NODE_ENV=production \
    SN_PORT=8080 \
    SN_HOST=0.0.0.0 \
    SN_DATA=/data \
    SN_ROOT=/srv/files

WORKDIR /app
COPY --chown=root:root package.json server.js launcher.js cli.js ./
COPY --chown=root:root lib ./lib
COPY --chown=root:root public ./public

# Pastas graváveis pertencem ao utilizador sem privilégios "node" (uid 1000)
RUN mkdir -p /data /srv/files && chown -R node:node /data /srv/files
USER node

VOLUME ["/data", "/srv/files"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.SN_PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

STOPSIGNAL SIGTERM
CMD ["node", "launcher.js"]
