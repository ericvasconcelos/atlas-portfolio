FROM node:22-alpine
WORKDIR /workspace
COPY apps/web/package*.json ./apps/web/
RUN cd apps/web && npm ci
COPY apps/web ./apps/web
COPY packages/contracts ./packages/contracts
WORKDIR /workspace/apps/web
RUN npm run contracts:generate && npm run build
CMD ["npm", "run", "start"]
