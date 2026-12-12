FROM python:3.11-slim

WORKDIR /app

COPY adk_service/requirements.txt ./adk_service/requirements.txt
RUN pip install --no-cache-dir -r adk_service/requirements.txt

COPY adk_service ./adk_service

RUN groupadd --system vantage && useradd --system --gid vantage --no-create-home vantage \
    && chown -R vantage:vantage /app

USER vantage

ENV PYTHONUNBUFFERED=1
EXPOSE 8001

CMD ["uvicorn", "adk_service.main:app", "--host", "0.0.0.0", "--port", "8001"]
