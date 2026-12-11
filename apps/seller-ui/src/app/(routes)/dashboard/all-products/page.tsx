"use client";

import React, { useMemo, useState } from "react";
import {
  BarChart,
  ChevronRight,
  Eye,
  Pencil,
  Plus,
  Search,
  Star,
  Trash,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";

import axiosInstance from "apps/seller-ui/src/utils/axiosInstance";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  useTable,
  stockFeatures,
  type ColumnDef,
  flexRender,
} from "@tanstack/react-table";
import DeleteConfirmationModal from "apps/seller-ui/src/shared/components/modals/delete.confirmation.modal";

type Product = {
  id: string;
  title: string;
  slug: string;
  image: string;
  sale_price: number;
  stock: number;
  category: string;
  ratings?: number;
};

const fetchProducts = async (): Promise<Product[]> => {
  const res = await axiosInstance.get("/api/v1/sellers/me/products", {
    params: { limit: 100 },
  });

  return res?.data?.data ?? [];
};

const deleteProduct = async (productId: string) => {
  await axiosInstance.delete(`/api/v1/products/${productId}`);
};

const restoreProduct = async (productId: string) => {
  await axiosInstance.post(`/api/v1/products/${productId}/restore`);
};

const ProductList = () => {
  const queryClient = useQueryClient();
  const [globalFilter, setGlobalFilter] = useState("");
  const [analyticsData, setAnalyticsData] = useState(null);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);

  const { data: products = [], isLoading } = useQuery<Product[]>({
    queryKey: ["shop-products"],
    queryFn: fetchProducts,
    staleTime: 1000 * 60 * 5,
  });

  const deleteMutation = useMutation({
    mutationFn: deleteProduct,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shop-products"] });
      setShowDeleteModal(false);
    },
  });

  const restoreMutation = useMutation({
    mutationFn: restoreProduct,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shop-products"] });
      setShowDeleteModal(false);
    },
  });

  const openAnalytics = (product: Product) => {
    setSelectedProduct(product);
    setShowAnalytics(true);
  };

  const openDeleteModal = (product: Product) => {
    setSelectedProduct(product);
    setShowDeleteModal(true);
  };

  const columns = useMemo(
    () => [
      {
        accessorKey: "image",
        header: "Image",
        cell: ({ row }: any) => (
          <Image
            src={row.original.images[0]?.url}
            alt={row.original.images[0]?.url}
            width={200}
            height={200}
            className="w-12 h-12 rounded-md object-cover"
          />
        ),
      },

      {
        accessorKey: "title",
        header: "Product Name",
        cell: ({ row }: any) => {
          const title = row.original.title;

          const truncatedTitle =
            title.length > 25 ? `${title.substring(0, 25)}...` : title;

          return (
            <Link
              href={`${process.env.NEXT_PUBLIC_USER_UI_LINK}/product/${row.original.slug}`}
              className="text-blue-400 hover:underline"
              title={title}
            >
              {truncatedTitle}
            </Link>
          );
        },
      },

      {
        accessorKey: "sale_price",
        header: "Price",
        cell: ({ row }: any) => <span>${row.original.sale_price}</span>,
      },

      {
        accessorKey: "stock",
        header: "Stock",
        cell: ({ row }: any) => (
          <span
            className={row.original.stock < 10 ? "text-red-500" : "text-white"}
          >
            {row.original.stock} left
          </span>
        ),
      },

      {
        accessorKey: "category",
        header: "Category",
      },

      {
        accessorKey: "ratings",
        header: "Rating",
        cell: ({ row }: any) => (
          <div className="flex items-center gap-1 text-yellow-400">
            <Star fill="#fde047" size={18} />
            <span className="text-white">{row.original.ratings ?? 5}</span>
          </div>
        ),
      },

      {
        id: "actions",
        header: "Actions",
        cell: ({ row }: any) => (
          <div className="flex gap-3">
            {/* View */}
            <Link
              href={`/product/${row.original.id}`}
              className="text-blue-400 hover:text-blue-300 transition"
            >
              <Eye size={18} />
            </Link>

            {/* Edit */}
            <Link
              href={`/product/edit/${row.original.id}`}
              className="text-yellow-400 hover:text-yellow-300 transition"
            >
              <Pencil size={18} />
            </Link>

            {/* Analytics */}
            <button
              type="button"
              className="text-green-400 hover:text-green-300 transition"
              onClick={() => openAnalytics(row.original)}
            >
              <BarChart size={18} />
            </button>

            {/* Delete */}
            <button
              type="button"
              className="text-red-400 hover:text-red-300 transition"
              onClick={() => openDeleteModal(row.original)}
            >
              <Trash size={18} />
            </button>
          </div>
        ),
      },
    ],
    [],
  );

  const table = useTable({
    data: products,
    columns,
    features: stockFeatures,

    state: {
      globalFilter,
    },

    onGlobalFilterChange: setGlobalFilter,
  });

  const rows = table.getRowModel().rows;

  return (
    <div className="w-full min-h-screen p-8">
      {/* Header */}
      <div className="flex items-center justify-between mb-1">
        <h2 className="text-2xl text-white font-semibold">All Products</h2>

        <Link
          href="/dashboard/create-product"
          className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg flex"
        >
          <Plus size={10}></Plus> Add Product
        </Link>
      </div>

      {/* Breadcrumbs */}
      <div className="flex items-center mb-4">
        <Link href={"/dashboard"} className="text-blue-400 cursor-pointer">
          Dashboard
        </Link>
        <ChevronRight size={20} className="text-gray-200" />
        <span className="text-white">All products</span>
      </div>

      {/* Search Bar*/}
      <div className="flex items-center bg-gray-900 p-2 rounded-md flex-1 mb-4">
        <Search size={18} className="mr-2 text-gray-400" />

        <input
          type="text"
          placeholder="Search products..."
          className="w-full bg-transparent text-white outline-none"
          value={globalFilter}
          onChange={(e) => setGlobalFilter(e.target.value)}
        />
      </div>

      {/* Table */}
      <div className="overflow-x-auto bg-gray-900 rounded-lg p-4">
        {isLoading ? (
          <p className="text-center text-white">Loading products...</p>
        ) : (
          <table className="w-full text-white">
            <thead>
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id} className="border-b border-gray-800">
                  {headerGroup.headers.map((header) => (
                    <th key={header.id} className="p-3 text-left">
                      {header.isPlaceholder
                        ? null
                        : flexRender(
                            header.column.columnDef.header,
                            header.getContext(),
                          )}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  className="border-b border-gray-800 hover: bg-gray-900 transition"
                >
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="p-3">
                      {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext(),
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {showDeleteModal && (
          <DeleteConfirmationModal
            product={selectedProduct}
            onClose={() => setShowDeleteModal(false)}
            onConfirm={() => {
              if (selectedProduct) deleteMutation.mutate(selectedProduct.id);
            }}
            onRestore={() => {
              if (selectedProduct) restoreMutation.mutate(selectedProduct.id);
            }}
          />
        )}
      </div>
    </div>
  );
};

export default ProductList;
