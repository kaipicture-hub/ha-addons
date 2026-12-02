ARG BUILD_FROM
FROM $BUILD_FROM

# Nur Python-Standardbibliothek nötig (SQLite ist dabei)
RUN apk add --no-cache python3 tzdata

COPY app /app
WORKDIR /app

CMD ["python3", "-u", "/app/server.py"]
