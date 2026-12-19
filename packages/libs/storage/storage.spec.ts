import { detectImageType } from './image-type';
import { createStorages } from './config';

const pad = (bytes: number[]) => Buffer.concat([Buffer.from(bytes), Buffer.alloc(16)]);

describe('detectImageType', () => {
  it('recognizes images by their first bytes', () => {
    expect(detectImageType(pad([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(detectImageType(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('png');
    expect(detectImageType(pad([...Buffer.from('GIF89a')]))).toBe('gif');
    expect(
      detectImageType(
        Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])
      )
    ).toBe('webp');
  });

  it('rejects anything else, whatever its name or Content-Type', () => {
    expect(detectImageType(Buffer.from('<html><script>alert(1)</script></html>'))).toBeUndefined();
    expect(detectImageType(Buffer.from([0xff, 0xd8]))).toBeUndefined();
  });
});

describe('createStorages', () => {
  it('uses S3 for new uploads and keeps ImageKit for older files', () => {
    const storages = createStorages({
      STORAGE_DRIVER: 's3',
      S3_BUCKET: 'images',
      S3_ENDPOINT: 'http://localhost:8333',
      S3_PUBLIC_URL: 'http://localhost:8333/images',
      IMAGEKIT_PRIVATE_KEY: 'private_test',
    });
    expect(storages.primary.name).toBe('s3');
    expect(storages.byName('imagekit')?.name).toBe('imagekit');
    expect(storages.byName('ftp')).toBeUndefined();
  });

  it('fails at startup when the chosen backend is not configured', () => {
    expect(() => createStorages({ STORAGE_DRIVER: 's3' })).toThrow(
      'STORAGE_DRIVER=s3 needs S3_BUCKET'
    );
  });
});
