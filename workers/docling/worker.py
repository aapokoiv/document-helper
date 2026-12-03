import json
import logging
import os
import signal
from datetime import datetime, timezone
from uuid import NAMESPACE_URL, UUID, uuid5

import pika

DOCUMENTS_EXCHANGE = "documents"
EXTRACTION_QUEUE = "documents.pdf-extraction"
POST_EXTRACTION_QUEUE = "documents.post-extraction"
VALIDATED_EVENT = "document.validated.v1"
EXTRACTED_EVENT = "document.extracted.v1"

log = logging.getLogger(__name__)


def read_validated_event(body):
    event = json.loads(body)
    if not isinstance(event, dict) or event.keys() != {
        "eventId",
        "documentId",
        "occurredAt",
    }:
        raise ValueError("Invalid document event envelope")
    if not all(isinstance(value, str) for value in event.values()):
        raise ValueError("Expected string event fields")
    for field in ("eventId", "documentId"):
        if str(UUID(event[field])) != event[field].lower():
            raise ValueError(f"Invalid UUID in {field}")
    if not event["occurredAt"].endswith("Z"):
        raise ValueError("Expected a UTC timestamp")
    datetime.fromisoformat(event["occurredAt"])
    return event


def mock_extract(document_id):
    return {
        "mock": True,
        "text": f"Example extracted text for document {document_id}.",
    }


def handle_delivery(channel, method, _properties, body):
    try:
        if method.routing_key != VALIDATED_EVENT:
            raise ValueError("Unexpected routing key")
        event = read_validated_event(body)
    except ValueError as error:
        log.warning("Dead-lettering invalid extraction delivery: %s", error)
        channel.basic_reject(delivery_tag=method.delivery_tag, requeue=False)
        return

    source_event_id = str(UUID(event["eventId"]))
    completion_id = str(uuid5(NAMESPACE_URL, f"{EXTRACTED_EVENT}:{source_event_id}"))
    completion = {
        "eventId": completion_id,
        "documentId": event["documentId"],
        "occurredAt": datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z"),
        "result": mock_extract(event["documentId"]),
    }
    channel.basic_publish(
        exchange=DOCUMENTS_EXCHANGE,
        routing_key=EXTRACTED_EVENT,
        body=json.dumps(completion).encode("utf-8"),
        properties=pika.BasicProperties(
            content_type="application/json",
            delivery_mode=2,
            message_id=completion_id,
            correlation_id=source_event_id,
        ),
        mandatory=True,
    )
    channel.basic_ack(delivery_tag=method.delivery_tag)
    log.info(
        "Published mock extraction for %s (event %s)",
        event["documentId"],
        completion_id,
    )


def main():
    params = pika.URLParameters(os.environ["RABBITMQ_URL"])
    user = os.getenv("RABBITMQ_USER")
    password = os.getenv("RABBITMQ_PASSWORD")
    if user or password:
        params.credentials = pika.credentials.PlainCredentials(
            user or params.credentials.username,
            password or params.credentials.password,
        )
    if params.heartbeat is None:
        params.heartbeat = 10
    params.socket_timeout = 5
    params.blocked_connection_timeout = 10

    with pika.BlockingConnection(params) as connection:
        channel = connection.channel()
        channel.queue_declare(queue=EXTRACTION_QUEUE, passive=True)
        channel.queue_declare(queue=POST_EXTRACTION_QUEUE, passive=True)
        channel.confirm_delivery()
        channel.basic_qos(prefetch_count=1)
        channel.basic_consume(
            queue=EXTRACTION_QUEUE, on_message_callback=handle_delivery
        )

        def stop(_signum, _frame):
            connection.add_callback_threadsafe(channel.stop_consuming)

        signal.signal(signal.SIGINT, stop)
        signal.signal(signal.SIGTERM, stop)
        log.info("Consuming from %s in mock mode", EXTRACTION_QUEUE)
        channel.start_consuming()


if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING)
    log.setLevel(logging.INFO)
    main()
