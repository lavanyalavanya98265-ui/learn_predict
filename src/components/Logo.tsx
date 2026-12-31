import React from 'react';

export function LearnPredictLogo({
  size = 36,
  variant = 'light',
}: {
  size?: number;
  variant?: 'light' | 'dark';
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        width="40"
        height="40"
        rx="10"
        fill={variant === 'dark' ? '#172554' : '#0F172A'}
      />
      {/* Graduation Cap Top */}
      <path
        d="M20 7L6 13.5L20 20L34 13.5L20 7Z"
        fill="#38BDF8"
        fillOpacity="0.95"
      />
      {/* Cap Tassel */}
      <path
        d="M31 15V22.5"
        stroke="#A78BFA"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="31" cy="23.5" r="1.5" fill="#A78BFA" />
      {/* Analytics Bars integrated beneath the cap base */}
      <rect x="11" y="25" width="3.5" height="7" rx="1" fill="#60A5FA" />
      <rect x="17.5" y="21.5" width="3.5" height="10.5" rx="1" fill="#818CF8" />
      <rect x="24" y="18" width="3.5" height="14" rx="1" fill="#A78BFA" />
      {/* Ascending trend line */}
      <path
        d="M11.5 23L19 18.5L26 15"
        stroke="#FFFFFF"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
