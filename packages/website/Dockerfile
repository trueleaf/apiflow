FROM node:20-alpine AS build

ARG USE_NPM_MIRROR=false

WORKDIR /app

COPY packages/website/package.json packages/website/package-lock.json ./packages/website/
RUN if [ "$USE_NPM_MIRROR" = "true" ]; then npm config set registry https://registry.npmmirror.com; fi

WORKDIR /app/packages/website
RUN npm ci

COPY packages/website/ ./
RUN npm run build

FROM nginx:1.27-alpine AS runtime

COPY --from=build /app/packages/website/out /usr/share/nginx/html
COPY packages/website/deploy/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 3000

CMD ["nginx", "-g", "daemon off;"]
