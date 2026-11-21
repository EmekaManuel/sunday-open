# Sunday Open: web page + recorder + publisher in one process (they share each state read)
FROM node:24-alpine

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY public ./public
COPY docs ./docs
COPY seed ./seed

# data/ is a mounted volume in production (SQLite, event indexes, publisher state)
RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV PORT=3000
ENV EMBED_WORKERS=1
EXPOSE 3000

CMD ["node", "--experimental-strip-types", "src/server.ts"]
