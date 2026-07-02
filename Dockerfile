FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
RUN mkdir -p /app/data
ENV NODE_ENV=production
ENV DB_FILE=/app/data/afs.db
EXPOSE 8788
CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.js"]
