FROM python:3.11-slim

WORKDIR /app/adk_service

COPY adk_service/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY adk_service ./

ENV PYTHONUNBUFFERED=1
EXPOSE 8001

CMD ["uvicorn", "adk_service.main:app", "--host", "0.0.0.0", "--port", "8001"]
