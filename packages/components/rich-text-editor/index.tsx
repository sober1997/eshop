"use client";
import dynamic from "next/dynamic";
import React, { useEffect, useRef, useState } from "react";
import "react-quill-new/dist/quill.snow.css";

const ReactQuill = dynamic(() => import("react-quill-new"), {
  ssr: false,
  loading: () => (
    <div className="h-[250px] rounded-md border border-gray-700 bg-gray-900" />
  ),
});

const RichTextEditor = ({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) => {
  const [editorValue, setEditorValue] = useState(value || "");
  const quillRef = useRef(false);
  useEffect(() => {
    if (!quillRef.current) {
      quillRef.current = true; // Mark as mounted

      setTimeout(() => {
        document.querySelectorAll(".ql-toolbar").forEach((toolbar, index) => {
          if (index > 0) {
            toolbar.remove();
          }
        });
      }, 100);
    }
  }, []);

  return (
    <div className="relative w-full max-w-full overflow-hidden rounded-md border border-gray-700 bg-transparent">
      <ReactQuill
        theme="snow"
        value={editorValue}
        onChange={(content: any) => {
          setEditorValue(content);
          onChange(content);
        }}
        modules={{
          toolbar: [
            [{ font: [] }],
            [{ header: [1, 2, 3, 4, 5, 6, false] }],
            [{ size: ["small", false, "large", "huge"] }],
            ["bold", "italic", "underline", "strike"],
            [{ color: [] }, { background: [] }],
            [{ script: "sub" }, { script: "super" }],
            [
              { list: "ordered" },
              { list: "bullet" },
              { indent: "-1" },
              { indent: "+1" },
            ],
            [{ align: [] }],
            ["blockquote", "code-block"],
            ["link", "image", "video"],
            ["clean"],
          ],
        }}
        placeholder="Write something amazing..."
        className="bg-transparent text-white w-full max-w-full"
        style={{ height: "320px" }}
      />
      <style>
        {`
        .ql-toolbar {
          background: transparent;
          border: 1px solid #444 !important;
          border-bottom: 1px solid #444 !important;
          flex-wrap: wrap;
          row-gap: 4px;
          position: relative;
          z-index: 2;
        }
        .ql-container {
          background: transparent !important;
          border: 1px solid #444 !important;
          border-top: none !important;
          color: white;
          max-width: 100%;
          height: 250px !important;
          overflow: hidden;
          position: relative;
        }
        .ql-picker {
          color: white !important;
        }
        .ql-editor {
          min-height: 0;
          height: 100%;
          overflow-y: auto !important;
          overflow-x: hidden;
          word-break: break-word;
          white-space: normal;
          padding-top: 12px;
        }
        .ql-snow {
          max-width: 100%;
          overflow: hidden;
        }
        .ql-editor.ql-blank::before {
          color: #aaa !important;
          left: 12px;
          top: 12px;
        }
        .ql-picker-options {
          background: #333 !important;
          color: white !important;
        }
        .ql-picker-item {
          color: white !important;
        }
        .ql-stroke {
          stroke: white !important;
        }
      `}
      </style>
    </div>
  );
};

export default RichTextEditor;
