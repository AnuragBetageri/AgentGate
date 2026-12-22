FROM node:24-slim

WORKDIR /workspace
RUN corepack enable

COPY . .
RUN HUSKY=0 pnpm install --frozen-lockfile
RUN pnpm exec nx build demo-mcp-postgres

EXPOSE 4000
CMD ["node", "dist/apps/demo-mcp-postgres/main.js"]
