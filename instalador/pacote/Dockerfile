FROM oven/bun:1@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8
WORKDIR /app
RUN mkdir -p /data/whatsapp-media && chown -R bun:bun /data
COPY servidor/ ./
USER bun
EXPOSE 3000
CMD ["bun", "server.js"]
