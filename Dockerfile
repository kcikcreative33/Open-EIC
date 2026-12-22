# Open EIC on a server (Railway). No npm install: the app has no dependencies.
FROM node:22-alpine
WORKDIR /app
COPY package.json server.js auth.js activity.js chat.js ./
COPY public ./public
ENV NODE_ENV=production \
    OFP_DATA=/data \
    OFP_TRUST_PROXY=1
EXPOSE 8640
CMD ["node", "server.js"]
