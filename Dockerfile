FROM node:22-bookworm-slim AS web
WORKDIR /build
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM ghcr.io/astral-sh/uv:0.13.14 AS uv
FROM python:3.13-slim-trixie
RUN apt-get update && apt-get install -y --no-install-recommends qemu-system-arm qemu-utils mtools device-tree-compiler && rm -rf /var/lib/apt/lists/*
COPY --from=uv /uv /usr/local/bin/uv
WORKDIR /app
ENV UV_PYTHON_DOWNLOADS=never PYTHONUNBUFFERED=1
COPY pyproject.toml uv.lock ./
COPY src/ src/
RUN uv sync --locked --no-dev
COPY --from=web /build/dist/ web/dist/
RUN install -d -o 65532 -g 65532 /data/pi4
USER 65532:65532
EXPOSE 8765
CMD ["/app/.venv/bin/python", "-m", "rpi_emulator.server", "--host", "0.0.0.0"]
