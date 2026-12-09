FROM node:22-bookworm-slim AS build
ARG VITE_DEFAULT_BOARD=
ENV VITE_DEFAULT_BOARD=$VITE_DEFAULT_BOARD
WORKDIR /app
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM nginx:1.27-alpine
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
