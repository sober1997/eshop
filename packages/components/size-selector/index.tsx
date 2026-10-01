import { Controller } from "react-hook-form";

const sizes = ["XS", "S", "M", "L", "XL", "XXL"];

const SizeSelector = ({ control, errors }: any) => {
  return (
    <div className="mt-2">
      <label className="mb-1 block font-semibold text-gray-300">Size</label>
      <Controller
        name="sizes"
        control={control}
        render={({ field }) => {
          const selectedSizes = field.value || [];

          return (
            <div className="flex flex-wrap gap-2">
              {sizes.map((size) => {
                const isSelected = selectedSizes.includes(size);

                return (
                  <button
                    key={size}
                    type="button"
                    onClick={() =>
                      field.onChange(
                        isSelected
                          ? selectedSizes.filter((s: string) => s !== size)
                          : [...selectedSizes, size],
                      )
                    }
                    className={`rounded-lg px-3 py-1 font-Poppins transition-colors ${
                      isSelected
                        ? "border border-[#ffffff6b] bg-gray-700 text-white"
                        : "bg-gray-800 text-gray-300"
                    }`}
                  >
                    {size}
                  </button>
                );
              })}
            </div>
          );
        }}
      />
    </div>
  );
};

export default SizeSelector;
