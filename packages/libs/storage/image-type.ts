// Detects the image format from the file's first bytes. The browser's
// Content-Type and the file name are chosen by the client, so they are
// not trusted: an HTML file renamed to .jpg would otherwise be stored and
// served from our domain.
const signatures: { type: ImageType; test: (b: Buffer) => boolean }[] = [
  { type: 'jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    type: 'png',
    test: (b) =>
      b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    type: 'webp',
    test: (b) =>
      b.subarray(0, 4).toString('latin1') === 'RIFF' &&
      b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
  {
    type: 'gif',
    test: (b) => ['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString('latin1')),
  },
];

export type ImageType = 'jpeg' | 'png' | 'webp' | 'gif';

export const detectImageType = (buffer: Buffer): ImageType | undefined =>
  signatures.find(({ test }) => buffer.length >= 12 && test(buffer))?.type;

export const imageMeta: Record<ImageType, { ext: string; contentType: string }> = {
  jpeg: { ext: 'jpg', contentType: 'image/jpeg' },
  png: { ext: 'png', contentType: 'image/png' },
  webp: { ext: 'webp', contentType: 'image/webp' },
  gif: { ext: 'gif', contentType: 'image/gif' },
};
