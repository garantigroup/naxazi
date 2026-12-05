FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 GARANTI_DATA_DIR=/data
WORKDIR /app
RUN groupadd -r garanti && useradd -r -g garanti garanti && mkdir -p /data && chown garanti:garanti /data
COPY server/requirements.txt /app/server/requirements.txt
RUN pip install --no-cache-dir -r /app/server/requirements.txt
COPY index.html /app/index.html
COPY server /app/server
EXPOSE 8000
CMD ["sh", "-c", "mkdir -p /data && chown garanti:garanti /data && exec gunicorn --bind 0.0.0.0:${PORT:-8000} --workers 2 --threads 4 --timeout 120 --user garanti --group garanti 'server.app:create_app()'"]
