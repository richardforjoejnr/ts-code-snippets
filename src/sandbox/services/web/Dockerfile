FROM node:26-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM nginx:1.31-alpine
# The base image fills in ${API_URL} at container start, so one build works on any port.
COPY templates /etc/nginx/templates
COPY --from=build /app/dist /usr/share/nginx/html
