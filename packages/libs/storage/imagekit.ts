import ImageKit, { toFile } from '@imagekit/nodejs';
import type { ObjectStorage } from './index';

export const createImageKitStorage = (privateKey: string): ObjectStorage => {
  const client = new ImageKit({ privateKey });

  return {
    name: 'imagekit',
    async put({ key, body }) {
      const slash = key.lastIndexOf('/');
      const uploaded = await client.files.upload({
        file: await toFile(body, key.slice(slash + 1)),
        fileName: key.slice(slash + 1),
        folder: `/${key.slice(0, slash)}`,
        useUniqueFileName: false,
      });
      return { fileId: uploaded.fileId ?? key, url: uploaded.url ?? '' };
    },
    async delete(fileId) {
      await client.files.delete(fileId);
    },
  };
};
