//@ts-check

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { composePlugins, withNx } = require('@nx/next');

// Product images are served from object storage: S3 (or the local
// SeaweedFS container) at MEDIA_URL, and ImageKit for older uploads.
const mediaUrl = new URL(
  process.env.MEDIA_URL ?? 'http://localhost:8333/product-images'
);
const isDev = process.env.NODE_ENV !== 'production';


/**
 * @type {import('@nx/next/plugins/with-nx').WithNxOptions}
 **/
const nextConfig = {
  // Use this to set Nx-specific options
  // See: https://nx.dev/recipes/next/next-config-setup
  nx: {},
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'ik.imagekit.io',
      },
      {
        protocol: /** @type {'http' | 'https'} */ (
          mediaUrl.protocol.replace(':', '')
        ),
        hostname: mediaUrl.hostname,
        port: mediaUrl.port,
        pathname: `${mediaUrl.pathname.replace(/\/$/, '')}/**`,
      },
    ],
    // Next refuses to optimize images from private addresses (an SSRF
    // guard); local storage runs on localhost, so allow it in development.
    dangerouslyAllowLocalIP: isDev,
  },
};

const plugins = [
  // Add more Next.js plugins to this list if needed.
  withNx,
];

module.exports = composePlugins(...plugins)(nextConfig);

