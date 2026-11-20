# Sunday Open Docker Container
FROM node:24-alpine

WORKDIR /app

# Copy application files
COPY package.json tsconfig.json* ./
COPY src ./src
COPY public ./public
COPY docs ./docs
COPY tests ./tests

# Create data directory for SQLite persistence
RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

# Start web server and minute recorder concurrently
CMD ["node", "--experimental-strip-types", "src/server.ts"]
