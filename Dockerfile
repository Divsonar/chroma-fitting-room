FROM oven/bun:1.4.4 AS ui
WORKDIR /src/frontend
COPY frontend/package.json frontend/bun.lock ./
RUN bun install --frozen-lockfile
COPY frontend/ ./
COPY shared/ /src/shared/
RUN bun --bun run build

FROM python:3.14-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8080
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --uid 10001 --no-create-home chroma
COPY backend/ backend/
COPY shared/ shared/
COPY --from=ui /src/frontend/dist frontend/dist
USER 10001
CMD ["sh", "-c", "exec python -m uvicorn backend.main:app --host 0.0.0.0 --port \"$PORT\" --no-access-log --ws-max-size 524288 --ws-max-queue 4"]
