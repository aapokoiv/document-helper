import math
import os
import re
from contextlib import closing
from pathlib import Path
from shutil import copyfileobj
from tempfile import TemporaryDirectory

import boto3
import psycopg
from botocore.config import Config
from docling.datamodel.accelerator_options import AcceleratorDevice, AcceleratorOptions
from docling.datamodel.base_models import ConversionStatus, InputFormat
from docling.datamodel.pipeline_options import OcrMode, PdfPipelineOptions, TesseractCliOcrOptions
from docling.document_converter import DocumentConverter, PdfFormatOption


class Extractor:
    def __init__(self):
        self.database_url = os.environ["DATABASE_URL"]
        self.bucket = os.environ["S3_BUCKET"]
        timeout = float(os.getenv("DOCLING_TIMEOUT_SECONDS", "120"))
        if not math.isfinite(timeout) or timeout <= 0:
            raise ValueError("DOCLING_TIMEOUT_SECONDS must be a positive number")

        self.storage = boto3.client(
            "s3",
            endpoint_url=os.environ["S3_INTERNAL_ENDPOINT"],
            region_name=os.environ["S3_REGION"],
            aws_access_key_id=os.environ["S3_ACCESS_KEY"],
            aws_secret_access_key=os.environ["S3_SECRET_KEY"],
            config=Config(
                s3={"addressing_style": "path"},
                request_checksum_calculation="when_required",
                connect_timeout=5,
                read_timeout=30,
                retries={"mode": "standard", "total_max_attempts": 3},
            ),
        )
        pipeline = PdfPipelineOptions(
            accelerator_options=AcceleratorOptions(device=AcceleratorDevice.CPU),
            document_timeout=timeout,
            do_ocr=True,
            ocr_options=TesseractCliOcrOptions(
                lang=["eng"], mode=OcrMode.PDF_AWARE_LAYOUT_REGIONS,
            ),
            do_table_structure=True,
            enable_remote_services=False,
        )
        self.converter = DocumentConverter(
            allowed_formats=[InputFormat.PDF],
            format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=pipeline)},
        )

    def extract(self, document_id, completion_id):
        with psycopg.connect(self.database_url, connect_timeout=5, options="-c statement_timeout=5000") as db:
            source = db.execute(
                "SELECT storage_key, storage_etag FROM documents WHERE id = %s AND status = 'validated'",
                (document_id,),
            ).fetchone()
        if source is None:
            raise ValueError("No validated document found")
        source_key, etag = source
        if not etag or not re.fullmatch(r'"[\x21\x23-\x7e]+"', etag):
            raise ValueError("No concrete ETag recorded for validated upload")

        artifact_key = f"documents/{document_id}/extractions/{completion_id}/docling.json"
        with TemporaryDirectory(prefix="docling-") as temp_dir:
            pdf_path = Path(temp_dir) / "upload.pdf"
            json_path = Path(temp_dir) / "docling.json"
            with pdf_path.open("wb") as pdf:
                upload = self.storage.get_object(Bucket=self.bucket, Key=source_key, IfMatch=etag)
                with closing(upload["Body"]) as body:
                    copyfileobj(body, pdf)

            result = self.converter.convert(pdf_path, raises_on_error=False)
            if result.status != ConversionStatus.SUCCESS:
                reasons = "; ".join(error.error_message for error in result.errors)
                raise RuntimeError(f"Docling conversion ended with {result.status.value}: {reasons}")
            result.document.save_as_json(json_path)
            with json_path.open("rb") as artifact:
                self.storage.put_object(
                    Bucket=self.bucket,
                    Key=artifact_key,
                    Body=artifact,
                    ContentType="application/json",
                )
        return {"bucket": self.bucket, "key": artifact_key}
