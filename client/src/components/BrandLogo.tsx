import React from 'react';
import { cn } from '@/lib/utils';

interface BrandLogoProps {
  className?: string;
  /** 'light' and 'auto' suit light surfaces (theme tokens); 'dark' is for dark backgrounds. */
  variant?: 'light' | 'dark' | 'auto';
  showText?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

const SIZES = {
  sm: { mark: 24, text: 'text-base', gap: 'gap-1.5' },
  md: { mark: 32, text: 'text-xl', gap: 'gap-2' },
  lg: { mark: 40, text: 'text-2xl', gap: 'gap-2.5' },
} as const;

/**
 * The CheckByAI mark: a "C" ring that stays open at the top right, where a
 * checkmark replaces the missing arc. Flat vector, two colours.
 */
export function BrandMark({
  className,
  size = 32,
  onDark = false,
}: {
  className?: string;
  size?: number;
  onDark?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn(onDark ? 'text-indigo-300' : 'text-primary', className)}
    >
      <path
        d="M26.6 7.6A14 14 0 1 0 31 28.6"
        stroke="currentColor"
        strokeWidth="6"
        strokeLinecap="round"
      />
      <path
        d="M14.5 20.5 19.5 25.5 33 9.5"
        stroke={onDark ? '#34D399' : '#10B981'}
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function BrandLogo({
  className,
  variant = 'auto',
  showText = true,
  size = 'md',
}: BrandLogoProps) {
  const onDark = variant === 'dark';
  const s = SIZES[size];

  return (
    <div
      role="img"
      aria-label="CheckByAI"
      className={cn('flex items-center select-none', s.gap, className)}
    >
      <BrandMark size={s.mark} onDark={onDark} />
      {showText && (
        <span
          aria-hidden="true"
          className={cn(
            'font-bold tracking-tight leading-none',
            s.text,
            onDark ? 'text-white' : 'text-foreground',
          )}
        >
          CheckBy
          <span className={onDark ? 'text-indigo-300' : 'text-primary'}>AI</span>
        </span>
      )}
    </div>
  );
}
