import * as React from "react";

const StarFilled = (props: React.SVGProps<SVGSVGElement>) => (
  <svg
    width={20}
    height={20}
    viewBox="0 0 20 20"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    {...props}
  >
    <path
      d="M10 1.5L12.45 6.5L18 7.1L13.9 10.9L15.2 16.4L10 13.3L4.8 16.4L6.1 10.9L2 7.1L7.55 6.5L10 1.5Z"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinejoin="round"
    />
  </svg>
);

export default StarFilled;
