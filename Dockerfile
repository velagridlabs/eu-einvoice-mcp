# syntax=docker/dockerfile:1
# The build stage runs on the builder's own platform: the output is plain JavaScript, so it is
# the same for every target and no step has to run under emulation.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:24-alpine
# The MCP Registry checks this label against "name" in server.json to prove ownership.
LABEL io.modelcontextprotocol.server.name="io.github.velagridlabs/eu-einvoice-mcp" \
      org.opencontainers.image.title="eu-einvoice-mcp" \
      org.opencontainers.image.description="MCP server for EU e-invoice validation: EN 16931 UBL/CII, XRechnung, ZUGFeRD, Factur-X, KSeF FA(2) and FA(3), Facturae and Veri*factu." \
      org.opencontainers.image.source="https://github.com/velagridlabs/eu-einvoice-mcp" \
      org.opencontainers.image.url="https://einvoice.velagridlabs.com" \
      org.opencontainers.image.vendor="VelaGrid Labs" \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY LICENSE ./
# Built-in non-root user of the official Node image (uid/gid 1000).
USER node
ENTRYPOINT ["node", "/app/dist/index.js"]
