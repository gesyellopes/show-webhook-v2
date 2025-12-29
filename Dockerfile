# Dockerfile
FROM node:20-alpine

WORKDIR /app

# Instala deps primeiro (cache)
COPY package*.json ./
RUN npm ci --omit=dev

# Copia o resto
COPY . .

# Coolify geralmente injeta PORT; a gente expõe 3000 como padrão
EXPOSE 3000

# Produção
CMD ["npm", "start"]