FROM python:3.13-slim
WORKDIR /app
COPY requirements-prod.txt .
RUN pip install --no-cache-dir -r requirements-prod.txt
COPY . .
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=5s --retries=3 --start-period=60s \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/ready', timeout=4)"]
# The largest valid message is 1032 bytes; uvicorn would otherwise buffer up to 16 MB of each.
# exec, so that "docker stop" reaches uvicorn and not only the shell.
# It runs as root because clips are written to a folder of the host (docker-compose.yml),
# where earlier containers have left folders that only root can write to.
CMD ["sh", "-c", "alembic upgrade head && python -m app.seed && exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --ws-max-size 4096"]
