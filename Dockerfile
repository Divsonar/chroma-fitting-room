# Immutable multi-platform manifests for both Linux amd64 and arm64.
FROM oven/bun:1.4.4@sha256:1d22548f177f4ff38e0c15baa3c2c46c6c2060ba2d1bc573bb4720b407548f1d AS ui
WORKDIR /src/frontend
COPY frontend/package.json frontend/bun.lock ./
RUN bun install --frozen-lockfile
COPY frontend/ ./
COPY shared/ /src/shared/
RUN --network=none bun --bun run build

FROM ui AS ui-tests
WORKDIR /src
COPY tests/ tests/
CMD ["bun", "test", "tests"]

FROM python:3.14.7-slim-bookworm@sha256:82bc3c539b8813ada9d68c63b40158fa002f7f33de9bf3312a3dfdc0620dff56 AS app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8080
WORKDIR /app
COPY requirements.txt .
RUN python -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: --require-hashes -r requirements.txt \
    && python -m pip check \
    && useradd --uid 10001 --no-create-home chroma
COPY backend/ backend/
COPY shared/ shared/
COPY --from=ui /src/frontend/dist frontend/dist
USER 10001
EXPOSE 8080
CMD ["sh", "-c", "exec python -m uvicorn backend.main:app --host 0.0.0.0 --port \"$PORT\" --no-access-log --ws-max-size 524288 --ws-max-queue 4"]

FROM app AS api-tests
USER root
COPY requirements-browser.txt .
RUN python -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: --require-hashes -r requirements-browser.txt \
    && python -m pip check
COPY tests/ tests/
USER 10001
CMD ["python", "-m", "unittest", "discover", "-s", "tests"]

FROM mcr.microsoft.com/playwright/python:v1.65.3-noble@sha256:480ed4660a817474a498c4d4f8cd58871a6d4354e57aa048d8ed53c3f2cc17f6 AS browser-tests
WORKDIR /verify
COPY requirements-browser.txt .
RUN python -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: --require-hashes -r requirements-browser.txt
COPY tests/__init__.py tests/archive_browser.py ./tests/
USER pwuser
CMD ["python", "-m", "tests.archive_browser", "--origin", "http://127.0.0.1:8080"]

# Keep the default image independent of the test runner and browser binaries.
FROM app AS runtime
