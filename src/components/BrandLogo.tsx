import React from 'react';

export const BrandLogo: React.FC<{ size?: number; dark?: boolean }> = ({ size = 32, dark = false }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className="shrink-0"
  >
    <rect width="64" height="64" rx="14" fill={dark ? '#1E293B' : '#0F172A'} />
    <path d="M17 42C17 28.1929 28.1929 17 42 17" stroke="#3B82F6" strokeWidth="4" strokeLinecap="round" />
    <path d="M24.5 42C24.5 32.335 32.335 24.5 42 24.5" stroke="#60A5FA" strokeWidth="3.5" strokeLinecap="round" />
    <path d="M32 42C32 36.4772 36.4772 32 42 32" stroke="#93C5FD" strokeWidth="3.5" strokeLinecap="round" />
    <circle cx="42" cy="42" r="3.5" fill="#FFFFFF" />
  </svg>
);
