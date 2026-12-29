FROM node:26-alpine
WORKDIR /app
COPY . .
ARG VERSION=unknown
ENV VERSION=$VERSION
USER node
CMD ["node", "src/server.mts"]
