import * as React from "react";

const HeartIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg
    width={24}
    height={22}
    viewBox="0 0 20 19"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    {...props}
  >
    {/* 右上阴影 */}
    <path
      d="M12.1 3.1C13.9 3.1 15.2 4.0 15.8 5.5"
      stroke="#BDBDBD"
      strokeWidth="2.2"
      strokeLinecap="round"
      opacity="0.8"
    />

    {/* 主心形 */}
    <path
      d="M10 3.248C8.018 1.24 4.42 1.472 2.813 3.733C0.707 6.46 1.316 10.82 5.278 13.29L10 16.41L14.722 13.29C18.684 10.82 19.293 6.46 17.187 3.733C15.58 1.472 11.982 1.24 10 3.248Z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export default HeartIcon;
