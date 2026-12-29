FROM node:26-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY . .
ARG VERSION=unknown
ENV VERSION=$VERSION
USER node
CMD ["node", "src/server.mts"]
