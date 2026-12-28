FROM python:3.11-slim

WORKDIR /app
ARG CYPHER_INSTALL_ML=false
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libsndfile1 && rm -rf /var/lib/apt/lists/*

COPY ml_backend/requirements*.txt ./ml_backend/
RUN if [ "$CYPHER_INSTALL_ML" = "true" ]; then \
      pip install --no-cache-dir -r ml_backend/requirements-ml.txt; \
    else \
      pip install --no-cache-dir -r ml_backend/requirements.txt; \
    fi

COPY ml_backend ./ml_backend

ENV PYTHONPATH=/app
EXPOSE 8000
CMD ["uvicorn", "ml_backend.api.main:app", "--host", "0.0.0.0", "--port", "8000"]
