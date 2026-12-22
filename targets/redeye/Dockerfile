# The image for Redeye's own tests. Build it from the root of the repository:
#   docker build -t redeye-self -f targets/redeye/Dockerfile .
FROM node:22-trixie

# Redeye mounts a checkout over /deps/work, so the packages live one folder up, where Node still finds them.
WORKDIR /deps
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

WORKDIR /deps/work
