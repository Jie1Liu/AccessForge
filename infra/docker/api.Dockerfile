# syntax=docker/dockerfile:1.7

FROM node:22-bookworm-slim AS scanner-builder

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
WORKDIR /workspace

RUN corepack enable && corepack prepare pnpm@10.12.4 --activate
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @accessforge/scanner...
RUN pnpm --filter @accessforge/scanner build
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @accessforge/scanner deploy --prod /opt/accessforge-scanner

FROM node:22-bookworm-slim

COPY --from=ghcr.io/astral-sh/uv:0.11.2 /uv /uvx /bin/

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV UV_COMPILE_BYTECODE=1
ENV UV_LINK_MODE=copy
ENV UV_NO_DEV=1
ENV UV_PYTHON_PREFERENCE=only-system
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
ENV PATH=/app/.venv/bin:$PATH
ENV ACCESSFORGE_SCANNER_COMMAND='["node","/opt/accessforge-scanner/dist/cli.js"]'
WORKDIR /app

RUN apt-get update \
    && apt-get install --yes --no-install-recommends ca-certificates git python3 python3-venv \
    && rm -rf /var/lib/apt/lists/*

COPY apps/api/pyproject.toml ./pyproject.toml
COPY apps/api/uv.lock ./uv.lock
COPY apps/api/app ./app
COPY apps/api/README.md ./README.md
COPY apps/api/alembic.ini ./alembic.ini
COPY apps/api/alembic ./alembic

RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --extra postgres --extra artifacts

COPY --from=scanner-builder /opt/accessforge-scanner /opt/accessforge-scanner

RUN /opt/accessforge-scanner/node_modules/.bin/playwright install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 accessforge \
    && useradd --uid 10001 --gid accessforge --create-home accessforge \
    && chown -R accessforge:accessforge /app /ms-playwright

USER accessforge
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/ready', timeout=3)" || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
