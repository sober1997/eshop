import { z } from 'zod';
import { loadEnv } from '../config';
import { storageDrivers, type ObjectStorage, type StorageDriver } from './index';
import { createS3Storage } from './s3';
import { createImageKitStorage } from './imagekit';

export const storageEnv = {
  // Backend for new uploads. Files already stored elsewhere are still
  // deleted through the backend recorded with them.
  STORAGE_DRIVER: z.enum(storageDrivers).default('s3'),
  S3_BUCKET: z.string().min(1).optional(),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_ENDPOINT: z.string().url().optional(),
  S3_PUBLIC_URL: z.string().url().optional(),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  IMAGEKIT_PRIVATE_KEY: z.string().min(1).optional(),
};

export type Storages = {
  // Where new files go.
  primary: ObjectStorage;
  // The backend that holds an existing file, if it is configured.
  byName: (name: string) => ObjectStorage | undefined;
};

export const createStorages = (
  source: NodeJS.ProcessEnv = process.env
): Storages => {
  const env = loadEnv(storageEnv, source);
  const configured = new Map<StorageDriver, ObjectStorage>();

  if (env.S3_BUCKET) {
    configured.set(
      's3',
      createS3Storage({
        bucket: env.S3_BUCKET,
        region: env.S3_REGION,
        endpoint: env.S3_ENDPOINT,
        publicUrl:
          env.S3_PUBLIC_URL ??
          `https://${env.S3_BUCKET}.s3.${env.S3_REGION}.amazonaws.com`,
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      })
    );
  }
  if (env.IMAGEKIT_PRIVATE_KEY) {
    configured.set('imagekit', createImageKitStorage(env.IMAGEKIT_PRIVATE_KEY));
  }

  const primary = configured.get(env.STORAGE_DRIVER);
  if (!primary) {
    const needs =
      env.STORAGE_DRIVER === 's3' ? 'S3_BUCKET' : 'IMAGEKIT_PRIVATE_KEY';
    throw new Error(
      `STORAGE_DRIVER=${env.STORAGE_DRIVER} needs ${needs} to be set`
    );
  }

  return {
    primary,
    byName: (name) => configured.get(name as StorageDriver),
  };
};
