import * as React from "react";

const CartIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <svg
    width={24}
    height={24}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    {...props}
  >
    {/* cart body */}
    <path
      d="M6 6h15l-2 9H7L6 6Z"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />

    {/* handle */}
    <path
      d="M6 6L5 3H2"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />

    {/* wheels */}
    <circle cx="9" cy="20" r="1.4" stroke="currentColor" strokeWidth="1.8" />
    <circle cx="18" cy="20" r="1.4" stroke="currentColor" strokeWidth="1.8" />
  </svg>
);

export default CartIcon;
