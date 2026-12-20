FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && mkdir /data /backups && chown 10001:10001 /data /backups
COPY *.py ./
COPY static ./static
# Git checkouts created with umask 077 must also work for the non-root runtime.
RUN chmod -R a+rX /app
USER 10001:10001
CMD ["uvicorn","main:app","--host","0.0.0.0","--port","8000","--no-access-log","--no-proxy-headers"]
