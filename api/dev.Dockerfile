FROM node:24-bookworm-slim AS development
ENV NODE_ENV=development
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY api ./api
USER node
EXPOSE 3000
CMD ["npm", "run", "dev"]

FROM development AS validator
USER root
RUN apt-get update && apt-get install -y --no-install-recommends qpdf && rm -rf /var/lib/apt/lists/*
USER node
CMD ["./node_modules/.bin/tsx", "api/workers/pdf-validator.ts"]

FROM development AS api
