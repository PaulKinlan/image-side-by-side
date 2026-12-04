FROM node:26-alpine

# Set the default working directory
WORKDIR /usr/src

# Install dependencies and build the app
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build && mv build/ /public
