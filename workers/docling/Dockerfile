FROM python:3.12-slim-bookworm

ENV PYTHONUNBUFFERED=1 \
    HOME=/home/worker \
    XDG_CACHE_HOME=/home/worker/.cache
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 tesseract-ocr tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o 10001 -g 10001 "$XDG_CACHE_HOME"
WORKDIR /app
COPY requirements.txt ./
# Install CPU wheels first to avoid pulling CUDA dependencies from PyPI.
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch==2.9.1 torchvision==0.24.1 \
    && pip install --no-cache-dir -r requirements.txt
COPY worker.py extraction.py ./

USER 10001:10001
CMD ["python", "worker.py"]
