import prisma from "@packages/libs/prisma";
import imagekit from "@packages/libs/imagekit";
import cron from "node-cron";

cron.schedule("0  * * * *", async () => {
  try {
    const now = new Date();

    const expiredProducts = await prisma.products.findMany({
      where: {
        isDeleted: true,
        deletedAt: {
          lte: now,
        },
      },
      include: {
        images: true,
      },
    });

    for (const product of expiredProducts) {
      for (const image of product.images) {
        if (!image.file_id) continue;

        try {
          await imagekit.files.delete(image.file_id);
        } catch (error) {
          console.error(
            `Failed to delete ImageKit file ${image.file_id} for product ${product.id}:`,
            error,
          );
        }
      }

      await prisma.images.deleteMany({
        where: { productId: product.id },
      });

      await prisma.products.delete({
        where: { id: product.id },
      });
    }

    console.log(`Processed ${expiredProducts.length} expired products.`);
  } catch (error) {
    console.error("Error occurred while deleting products:", error);
  }
});
