// Grants or removes the admin role: node scripts/set-user-role.mjs <email> <admin|customer>
// (npm run user:role -- <email> <role>). Admin is never self-service, so
// it is assigned out of band with database access.
//
// The account's existing sessions are revoked and its cached copy dropped,
// so the change applies on the next login rather than when tokens expire.
import 'dotenv/config';
import { MongoClient } from 'mongodb';
import Redis from 'ioredis';

const [email, role] = process.argv.slice(2);
if (!email || !['admin', 'customer'].includes(role)) {
  console.error(
    'usage: node scripts/set-user-role.mjs <email> <admin|customer>'
  );
  process.exit(1);
}

const mongo = new MongoClient(process.env.DATABASE_URL);
const redis = new Redis(process.env.REDIS_DATABASE_URI);
const SEVEN_DAYS = 7 * 24 * 60 * 60;

try {
  await mongo.connect();
  const user = await mongo
    .db()
    .collection('users')
    .findOneAndUpdate(
      { email },
      { $set: { role } },
      { returnDocument: 'after' }
    );
  if (!user) {
    console.error(`No user with email ${email}`);
    process.exitCode = 1;
  } else {
    const id = user._id.toString();
    // Same keys as packages/libs/auth/session-store.ts.
    await redis.set(
      `auth:valid-after:${id}`,
      String(Date.now()),
      'EX',
      SEVEN_DAYS
    );
    await redis.del(`auth:account:user:${id}`);
    console.log(`${email} is now ${role}; existing sessions were signed out.`);
  }
} finally {
  await mongo.close();
  redis.disconnect();
}
