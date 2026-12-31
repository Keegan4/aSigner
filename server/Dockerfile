FROM python:3.13-slim
WORKDIR /app
COPY requirements-prod.txt .
RUN pip install --no-cache-dir -r requirements-prod.txt
COPY . .
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=5s --retries=3 --start-period=60s \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/ready', timeout=4)"]
# The largest valid message is 3 frames of 1024 bytes; uvicorn would otherwise buffer up to 16 MB of each.
# Next keeps its connections for 5 s, uvicorn's own limit. A request sent just as uvicorn hangs up
# is answered 500 by Next, so uvicorn must be the one to wait longer.
# When stopping, uvicorn closes the sockets at once and then waits for what is still being done:
# up to a minute for sentences, but Docker kills after 10 s. Meanwhile nobody is served.
# exec, so that "docker stop" reaches uvicorn and not only the shell.
# It runs as root because clips are written to a folder of the host (docker-compose.yml),
# where earlier containers have left folders that only root can write to.
CMD ["sh", "-c", "alembic upgrade head && python -m app.seed && exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --ws-max-size 4096 --timeout-keep-alive 30 --timeout-graceful-shutdown 5"]
