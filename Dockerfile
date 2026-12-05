# The sandbox. The agent is root in the container, but it sees only two host
# directories: this repo at /selfmade and the project at /work (see ./run).
FROM node:24-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* \
 && git config --system user.name selfmade \
 && git config --system user.email selfmade@localhost \
 && git config --system --add safe.directory '*'
WORKDIR /work
CMD ["sh", "-c", "[ -d /selfmade/node_modules ] || npm ci --prefix /selfmade --silent; exec node /selfmade/supervisor.js"]
