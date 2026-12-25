import React, { useId } from 'react'
import { cn } from '@/lib/class-names'

export const GUANLAN_NAME = '观澜'
export const GUANLAN_PRODUCT_TITLE = '观澜 · 经营参谋'
export const GUANLAN_ENGLISH_SUB = 'GUANLAN ADVISOR'

export type GuanlanCoBranding = {
  /** Primary co-branded product lockup, e.g. "观澜 · 经营参谋" */
  brandTitle: string
  /** Extracted short company name without redundant suffix, e.g. "九腾" */
  companyShort: string | null
  /** Tenant-specific subtitle for sidebar / header cards, e.g. "九腾 · 专属参谋室" */
  tenantSubtitle: string
  /** Browser tab & PWA title, e.g. "观澜 · 九腾经营参谋" */
  documentTitle: string
  /** Executive desk hero headline, e.g. "九腾 · 观澜经营参谋" */
  heroHeadline: string
}

/**
 * Normalizes tenantName (such as "九腾经营参谋" or "九腾集团") into a harmonious
 * co-branded hierarchy without duplicating "经营参谋".
 */
export function resolveGuanlanCoBranding(tenantName?: string | null): GuanlanCoBranding {
  const raw = typeof tenantName === 'string' ? tenantName.trim() : ''
  if (!raw || raw === '经营参谋' || raw === '风神经营参谋' || raw === GUANLAN_PRODUCT_TITLE) {
    return {
      brandTitle: GUANLAN_PRODUCT_TITLE,
      companyShort: null,
      tenantSubtitle: '企业专属 AI 决策参谋室',
      documentTitle: GUANLAN_PRODUCT_TITLE,
      heroHeadline: GUANLAN_PRODUCT_TITLE
    }
  }

  const stripped = raw
    .replace(/专属经营参谋室?$/u, '')
    .replace(/经营参谋$/u, '')
    .replace(/^风神/u, '')
    .trim()
  const companyShort = stripped || raw
  const normalizedTenant = raw.endsWith('经营参谋') ? raw : `${companyShort}经营参谋`

  return {
    brandTitle: GUANLAN_PRODUCT_TITLE,
    companyShort,
    tenantSubtitle: `${companyShort} · 专属参谋室`,
    documentTitle: `${GUANLAN_NAME} · ${normalizedTenant}`,
    heroHeadline: `${companyShort} · ${GUANLAN_PRODUCT_TITLE}`
  }
}

export type GuanlanSealLogoProps = {
  size?: number
  className?: string
  title?: string
}

/**
 * 「观澜」现代几何汉印篆章徽标（玄曜黑石底 × 朱砂印纹 × 宣纸铂白）.
 * Uses per-instance SVG gradient IDs so titlebar, sidebar, and hero badges never collide.
 */
export function GuanlanSealLogo({
  size = 36,
  className,
  title = '观澜徽标'
}: GuanlanSealLogoProps): React.JSX.Element {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const stoneId = `gl-stone-${uid}`
  const vermilionId = `gl-verm-${uid}`

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={title}
      className={cn('shrink-0 select-none', className)}
    >
      <defs>
        <linearGradient id={stoneId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#141416" />
          <stop offset="100%" stopColor="#242220" />
        </linearGradient>
        <linearGradient
          id={vermilionId}
          x1="12"
          y1="12"
          x2="48"
          y2="52"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FB923C" />
          <stop offset="55%" stopColor="#EA580C" />
          <stop offset="100%" stopColor="#C2410C" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill={`url(#${stoneId})`} />
      <rect
        x="0.75"
        y="0.75"
        width="62.5"
        height="62.5"
        rx="14.25"
        stroke="#FFFFFF"
        strokeOpacity="0.1"
        strokeWidth="1.5"
      />
      <rect
        x="6"
        y="6"
        width="52"
        height="52"
        rx="11"
        stroke={`url(#${vermilionId})`}
        strokeOpacity="0.4"
        strokeWidth="1.75"
      />
      {/* Left radical: 「又」+ 底部双折「澜」印纹 in Vermilion */}
      <path
        d="M14 18.5H26.5L15.2 36.2"
        stroke={`url(#${vermilionId})`}
        strokeWidth="3.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14.8 24.8L26.8 36.2"
        stroke={`url(#${vermilionId})`}
        strokeWidth="3.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M13.6 46L18 42.8L22.4 46L26.8 42.8"
        stroke={`url(#${vermilionId})`}
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Right radical: 「见」高台明目 in Warm Paper Platinum */}
      <rect
        x="34"
        y="17.5"
        width="14.5"
        height="16.8"
        rx="2.6"
        stroke="#FAF8F5"
        strokeWidth="3.8"
      />
      <path
        d="M38 25.9H44.5"
        stroke={`url(#${vermilionId})`}
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <path d="M38 34.3L33 46.3" stroke="#FAF8F5" strokeWidth="3.8" strokeLinecap="round" />
      <path
        d="M44.5 34.3V43.8C44.5 45.4 45.5 46.3 47.2 46.3H50.2V42.3"
        stroke="#FAF8F5"
        strokeWidth="3.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
