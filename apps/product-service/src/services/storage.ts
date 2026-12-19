import { createStorages } from '@packages/libs/storage/config';

// Configured from STORAGE_DRIVER and the S3_* / IMAGEKIT_* variables.
export const storages = createStorages();
