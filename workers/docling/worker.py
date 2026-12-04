import json
import logging
import os
import signal
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from functools import partial
from uuid import NAMESPACE_URL, UUID, uuid5

import pika

from extraction import Extractor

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


def handle_delivery(
    extractor, executor, connection, channel, method, _properties, body
):
    try:
        if method.routing_key != VALIDATED_EVENT:
            raise ValueError("Unexpected routing key")
        event = read_validated_event(body)
    except ValueError as error:
        log.warning("Dead-lettering invalid extraction delivery: %s", error)
        channel.basic_reject(delivery_tag=method.delivery_tag, requeue=False)
        return

    source_event_id = str(UUID(event["eventId"]))
    document_id = str(UUID(event["documentId"]))
    completion_id = str(uuid5(NAMESPACE_URL, f"{EXTRACTED_EVENT}:{source_event_id}"))
    log.info("Extracting document %s (source event %s)", document_id, source_event_id)
    job = executor.submit(extractor.extract, document_id, completion_id)

    def schedule_completion(future):
        try:
            connection.add_callback_threadsafe(
                partial(
                    finish_delivery,
                    channel,
                    method.delivery_tag,
                    document_id,
                    source_event_id,
                    completion_id,
                    future,
                )
            )
        except pika.exceptions.ConnectionWrongStateError:
            log.warning(
                "Connection closed before settling extraction for %s", document_id
            )

    job.add_done_callback(schedule_completion)


def finish_delivery(
    channel, delivery_tag, document_id, source_event_id, completion_id, future
):
    try:
        artifact = future.result()
    except Exception:
        log.exception(
            "Dead-lettering failed extraction for %s (source event %s)",
            document_id,
            source_event_id,
        )
        channel.basic_reject(delivery_tag=delivery_tag, requeue=False)
        return

    completion = {
        "eventId": completion_id,
        "documentId": document_id,
        "occurredAt": datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z"),
        "artifact": artifact,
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
    channel.basic_ack(delivery_tag=delivery_tag)
    log.info(
        "Published extraction for %s (event %s, artifact s3://%s/%s)",
        document_id,
        completion_id,
        artifact["bucket"],
        artifact["key"],
    )


def open_consumer_channel(connection):
    for attempt in range(10):
        channel = connection.channel()
        try:
            channel.queue_declare(queue=EXTRACTION_QUEUE, passive=True)
            channel.queue_declare(queue=POST_EXTRACTION_QUEUE, passive=True)
            return channel
        except pika.exceptions.ChannelClosedByBroker as error:
            if error.reply_code != 404 or attempt == 9:
                raise
            connection.sleep(1)


def main():
    extractor = Extractor()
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

    with (
        ThreadPoolExecutor(max_workers=1) as executor,
        pika.BlockingConnection(params) as connection,
    ):
        channel = open_consumer_channel(connection)
        channel.confirm_delivery()
        channel.basic_qos(prefetch_count=1)
        channel.basic_consume(
            queue=EXTRACTION_QUEUE,
            on_message_callback=partial(
                handle_delivery, extractor, executor, connection
            ),
        )

        def stop(_signum, _frame):
            try:
                connection.add_callback_threadsafe(channel.stop_consuming)
            except pika.exceptions.ConnectionWrongStateError:
                pass

        signal.signal(signal.SIGINT, stop)
        signal.signal(signal.SIGTERM, stop)
        log.info("Consuming from %s with English OCR", EXTRACTION_QUEUE)
        channel.start_consuming()


if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING)
    log.setLevel(logging.INFO)
    main()
