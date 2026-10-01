import prisma from "@packages/libs/prisma";
import cron from "node-cron";

cron.schedule("0  * * * *", async () => {
  try {
    const now = new Date();
    // Delete products where 'deletedAt' is older than 24 hours
    const deletedProducts = await prisma.products.deleteMany({
      where: {
        isDeleted: true,
        deletedAt: {
          lte: now,
        },
      },
    });
    console.log(`Deleted ${deletedProducts.count} products permanently.`);
  } catch (error) {
    console.error("Error occurred while deleting products:", error);
  }
});
