import { Pencil, X } from "lucide-react";
import Image from "next/image";
import React, { useEffect, useState } from "react";

const ImagePlaceholder = ({
  size,
  small,
  onImageChange,
  onRemove,
  images,
  defaultImage = null,
  index = null,
  setSelectedImage,
  setOpenImageModal,
  pictureUploadingLoader,
}: {
  size: string;
  pictureUploadingLoader: boolean;
  small?: boolean;
  onImageChange: (file: File | null, index: number) => void;
  onRemove?: (index: number) => void;
  images: any;
  defaultImage?: string | null;
  setSelectedImage?: (e: string) => void;
  setOpenImageModal?: (openImageModal: boolean) => void;
  index?: any;
}) => {
  const image = index !== null ? images?.[index] : null;
  const [imagePreview, setImagePreview] = useState<string | null>(defaultImage);

  useEffect(() => {
    if (!image) {
      setImagePreview(defaultImage ?? null);
      return undefined;
    }

    if (typeof image === "string") {
      setImagePreview(image);
      return undefined;
    }

    if (
      typeof image === "object" &&
      "file_url" in image &&
      typeof image.file_url === "string"
    ) {
      setImagePreview(image.file_url);
      return undefined;
    }

    if (image instanceof File) {
      const previewUrl = URL.createObjectURL(image);
      setImagePreview(previewUrl);

      return () => URL.revokeObjectURL(previewUrl);
    }

    setImagePreview(defaultImage ?? null);
    return undefined;
  }, [image, defaultImage]);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    onImageChange(file, index ?? 0);
  };
  return (
    <div
      className={`relative ${small ? "h-[180px]" : "h-[450px]"} w-full cursor-pointer bg-[#1e1e1e] border border-gray-600 rounded-lg flex flex-col justify-center items-center`}
    >
      <input
        type="file"
        accept="image/*"
        className="hidden"
        id={`image-upload-${index}`}
        onChange={handleFileChange}
      />
      {imagePreview ? (
        <>
          <button
            type="button"
            disabled={pictureUploadingLoader}
            onClick={() => {
              setImagePreview(null);
              onRemove?.(index!);
            }}
            className="absolute top-3 right-3 p-2 !rounded bg-red-600 showdow-lg"
          >
            <X size={16} />
          </button>
          {/* <button
            disabled={pictureUploadingLoader}
            className="absolute top-3 right-[70px] p-2 !rounded bg-blue-500 shadow-lg cursor-pointer"
            onClick={() => {
              setOpenImageModal(true);
              setSelectedImage(images[index].file_url);
            }}
          >
            <WandSparkles size={16} />
          </button> */}
        </>
      ) : (
        <label
          htmlFor={`image-upload-${index}`}
          className="absolute top-3 right-3 p-2 !rounded bg-slate-700 cursor-pointer"
        >
          <Pencil size={16} />
        </label>
      )}

      {imagePreview ? (
        <Image
          width={400}
          height={300}
          src={imagePreview}
          alt="uploaded"
          unoptimized
          className="w-full h-full object-cover rounded-lg"
        />
      ) : (
        <>
          <p
            className={`text-gray-400 ${small ? "text-xl" : "text-4xl"} font-semibold`}
          >
            {size}
          </p>
          <p
            className={`text-gray-500 ${small ? "text-sm" : "text-lg"} pt-2 text-center`}
          >
            Please choose an image <br />
            according to the expected ratio
          </p>
        </>
      )}
    </div>
  );
};

export default ImagePlaceholder;
