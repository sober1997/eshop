import "dotenv/config";
import { PrismaClient } from "../../../prisma/generated/client";

declare global {
    namespace globalThis {
        var prismadb: PrismaClient | undefined;
    }
}

// Product embeddings are large and only the search code needs them, so
// they are left out of every query unless one asks for them.
const prisma =
    global.prismadb ||
    new PrismaClient({ omit: { products: { embedding: true } } });

if (process.env.NODE_ENV !== "production") {
    global.prismadb = prisma;
}

export default prisma;

