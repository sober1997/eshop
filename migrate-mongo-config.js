// migrate-mongo: versioned MongoDB changes that Prisma cannot express:
// data backfills, text indexes and $jsonSchema validators. Regular indexes
// live in prisma/schema.prisma and are applied with `prisma db push`.
// Run: npm run db:migrate (status: npm run db:migrate:status).
require('dotenv/config');

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required to run migrations');

// The database name is the path segment of the connection string
// (mongodb://host:27017/<name>?options).
const databaseName = url.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^/?]+)/)?.[1];
if (!databaseName) {
  throw new Error('DATABASE_URL must include a database name');
}

module.exports = {
  mongodb: { url, databaseName, options: {} },
  migrationsDir: 'migrations',
  changelogCollectionName: 'changelog',
  lockCollectionName: 'changelog_lock',
  // Stops two deploys from running migrations at the same time.
  lockTtl: 300,
  migrationFileExtension: '.js',
  useFileHash: false,
  moduleSystem: 'commonjs',
};
