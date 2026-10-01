import prisma from "@packages/libs/prisma";

const initializeSiteConfig = async () => {
  try {
    const existingConfig = await prisma.site_config.findFirst();
    if (!existingConfig) {
      await prisma.site_config.create({
        data: {
          categories: [
            "Electronics",
            "Fashion",
            "Home & Kitchen",
            "Sports & Fitness",
            "Toys",
          ],
          subCategories: {
            Electronics: ["Mobile Phones", "Laptops"],
            Fashion: ["Clothing", "Shoes"],
            "Home & Kitchen": ["Furniture", "Appliances", "Decor"],
            "Sports & Fitness": ["Exercise Equipment", "Outdoor Gear"],
            Toys: ["Action Figures", "Dolls", "Educational Toys"],
          },
        },
      });
    }
  } catch (error) {
    console.error("Error initializing site config:", error);
    throw error;
  }
};

export default initializeSiteConfig;
