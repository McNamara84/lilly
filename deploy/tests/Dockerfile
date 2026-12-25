FROM docker/compose-bin:v5.8.1@sha256:37ba7d58d1177e10aa5a1bd0053aab6b8c4e09f20f24f5f27b5684bd430164cb AS compose
FROM python:3.15.3-slim-trixie@sha256:0f67aa500f18586fe4e9bb124c4431661e28e5254fddab76027fc8b8fc751b8a

# Linux host tools for local Windows/macOS acceptance and coverage runs.
RUN apt-get update && apt-get install -y --no-install-recommends \
    docker.io docker-cli curl systemd ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=compose /docker-compose /usr/libexec/docker/cli-plugins/docker-compose
RUN pip install --no-cache-dir coverage==7.18.0
WORKDIR /workspace
