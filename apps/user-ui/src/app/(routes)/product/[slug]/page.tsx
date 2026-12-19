import axiosInstance from 'apps/user-ui/src/utils/axiosInstance';
import React from 'react';
import { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isAxiosError } from 'axios';
import ProductDetails from 'apps/user-ui/src/shared/modules/product/product-details';

async function fetchProductDetails(slug: string) {
  try {
    const response = await axiosInstance.get(
      `/api/v1/products/${encodeURIComponent(slug)}`
    );
    return response.data.data;
  } catch (error) {
    if (isAxiosError(error) && error.response?.status === 404) notFound();
    throw error;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const product = await fetchProductDetails(slug);
  return {
    title: `${product?.title} | Eshop Marketplace`,
    description:
      product?.short_description || 'Discover high-quality products on Eshop.',
    openGraph: {
      title: product?.title,
      description: product?.short_description || '',
      images: [product?.images?.[0]?.url || '/default-image.jpg'],
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title: product?.title,
      description: product?.short_description || '',
      images: [product?.images?.[0].url || '/default-image.jpg'],
    },
  };
}

const Page = async ({ params }: { params: Promise<{ slug: string }> }) => {
  const { slug } = await params;
  const productDetails = await fetchProductDetails(slug);

  return <ProductDetails productDetails={productDetails}></ProductDetails>;
};
export default Page;
