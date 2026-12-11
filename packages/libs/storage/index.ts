// Where uploaded files (product images) are stored. Services depend on
// this interface, not on a vendor SDK, so the backend is a configuration
// choice: S3 in AWS, MinIO (S3-compatible) locally, or ImageKit.
export type StoredObject = {
  // The id to delete the object with later.
  fileId: string;
  // A public URL the browser can load.
  url: string;
};

export type PutObject = {
  // Path-like name, e.g. products/<shopId>/<uuid>.webp
  key: string;
  body: Buffer;
  contentType: string;
};

export interface ObjectStorage {
  // Recorded next to each stored file, so a file is deleted through the
  // backend that holds it even after the default backend changes.
  readonly name: StorageDriver;
  put(object: PutObject): Promise<StoredObject>;
  delete(fileId: string): Promise<void>;
}

export const storageDrivers = ['s3', 'imagekit'] as const;
export type StorageDriver = (typeof storageDrivers)[number];
