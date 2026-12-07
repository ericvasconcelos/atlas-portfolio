import os
import time

import boto3
from botocore.client import Config
from botocore.exceptions import BotoCoreError, ClientError


def client():
    return boto3.client(
        "s3",
        endpoint_url=os.getenv("S3_ENDPOINT", "http://storage:8333"),
        aws_access_key_id=os.getenv("S3_ACCESS_KEY", "atlas-local"),
        aws_secret_access_key=os.getenv("S3_SECRET_KEY", "atlas-local-secret"),
        region_name="us-east-1",
        config=Config(s3={"addressing_style": "path"}),
    )


def ensure_bucket(s3, bucket: str) -> None:
    try:
        s3.head_bucket(Bucket=bucket)
    except ClientError as error:
        code = str(error.response.get("Error", {}).get("Code", ""))
        if code not in {"404", "NoSuchBucket", "NotFound"}:
            raise
        s3.create_bucket(Bucket=bucket)


def put_upload(key: str, data: bytes, content_type: str) -> None:
    s3 = client()
    bucket = os.getenv("S3_BUCKET", "atlas-files")
    last_error = None
    for attempt in range(6):
        try:
            ensure_bucket(s3, bucket)
            s3.put_object(Bucket=bucket, Key=key, Body=data, ContentType=content_type)
            return
        except (BotoCoreError, ClientError) as error:
            last_error = error
            if isinstance(error, ClientError):
                code = str(error.response.get("Error", {}).get("Code", ""))
                if code not in {"404", "NoSuchBucket", "NotFound", "InternalError", "SlowDown"}:
                    raise
            if attempt < 5:
                time.sleep(0.5 * (attempt + 1))
    if last_error:
        raise last_error


def get_object_bytes(key: str) -> bytes:
    """Read a private object for an API-authorized download."""
    s3 = client()
    bucket = os.getenv("S3_BUCKET", "atlas-files")
    response = s3.get_object(Bucket=bucket, Key=key)
    return response["Body"].read()


def delete_object(key: str) -> None:
    """Delete a private object; S3-compatible deletion is safe to repeat."""
    client().delete_object(Bucket=os.getenv("S3_BUCKET", "atlas-files"), Key=key)
