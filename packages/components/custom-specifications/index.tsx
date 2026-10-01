import React from "react";
import { Controller, useFieldArray } from "react-hook-form";
import Input from "../input";
import { PlusCircle, Trash2 } from "lucide-react";

const CustomSpecifications = ({ control, errors }: any) => {
  const { fields, append, remove } = useFieldArray({
    control,
    name: "custom_specifications",
  });
  return (
    <div>
      <label className="block font-semibold text-gray-300 mb-1">
        Custom Specifictions
      </label>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_44px] items-end gap-2">
          <label className="block font-semibold text-gray-300">
            Specification Name
          </label>
          <label className="block font-semibold text-gray-300">Value</label>
          <div />
        </div>
        {fields?.map((item, index) => (
          <div
            key={index}
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_44px] items-center gap-2 pb-1"
          >
            <div className="min-w-0">
              <Controller
                name={`custom_specifications.${index}.name`}
                control={control}
                rules={{ required: "Specification name is required!" }}
                render={({ field }) => (
                  <Input
                    placeholder="e.g., Battery life, Weight, Material"
                    {...field}
                  />
                )}
              />
            </div>
            <div className="min-w-0">
              <Controller
                name={`custom_specifications.${index}.value`}
                control={control}
                rules={{ required: "Value is required!" }}
                render={({ field }) => (
                  <Input
                    placeholder="e.g., 4000mAh, 1.5kg, Plastic"
                    {...field}
                  />
                )}
              />
            </div>
            <div className="flex items-center justify-center">
              <button
                type="button"
                className="flex h-10 w-10 items-center justify-center rounded-md text-red-500 hover:text-red-700"
                onClick={() => remove(index)}
                aria-label={`Remove specification ${index + 1}`}
              >
                <Trash2 size={20} />
              </button>
            </div>
          </div>
        ))}
        <button
          type="button"
          className="flex items-center gap-2 text-blue-500 hover:text-blue-600"
          onClick={() => append({ name: "", value: "" })}
        >
          <PlusCircle size={20} />
          Add Specification
        </button>
      </div>
      {errors?.custom_specifications && (
        <p className="text-red-500 text-xs mt-1">
          {errors.custom_specifications.message as string}
        </p>
      )}
    </div>
  );
};

export default CustomSpecifications;
