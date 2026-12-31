FROM node:22-alpine
WORKDIR /app
COPY host.js ./
COPY web ./web
RUN mkdir /data && chown node:node /data
ENV HOST=0.0.0.0 PORT=4748 DATA_DIR=/data
USER node
VOLUME /data
EXPOSE 4748
CMD ["node", "host.js"]
