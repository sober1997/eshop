import {
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { ObjectStorage } from './index';

export type S3Options = {
  bucket: string;
  region: string;
  // Base URL objects are served from, e.g. a CloudFront domain or
  // http://localhost:9000/<bucket> for MinIO.
  publicUrl: string;
  // Set for S3-compatible servers such as MinIO; omit for AWS.
  endpoint?: string;
  // Explicit keys for MinIO. In AWS leave them unset and let the SDK use
  // the pod's IAM role.
  accessKeyId?: string;
  secretAccessKey?: string;
};

export const createS3Storage = (options: S3Options): ObjectStorage => {
  const client = new S3Client({
    region: options.region,
    ...(options.endpoint && {
      endpoint: options.endpoint,
      // MinIO serves buckets as paths (host/bucket/key), not subdomains.
      forcePathStyle: true,
    }),
    ...(options.accessKeyId &&
      options.secretAccessKey && {
        credentials: {
          accessKeyId: options.accessKeyId,
          secretAccessKey: options.secretAccessKey,
        },
      }),
  });
  const base = options.publicUrl.replace(/\/+$/, '');

  return {
    name: 's3',
    async put({ key, body, contentType }) {
      await client.send(
        new PutObjectCommand({
          Bucket: options.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          // Keys contain a random id, so an object never changes.
          CacheControl: 'public, max-age=31536000, immutable',
        })
      );
      return { fileId: key, url: `${base}/${key}` };
    },
    async delete(fileId) {
      await client.send(
        new DeleteObjectCommand({ Bucket: options.bucket, Key: fileId })
      );
    },
  };
};
