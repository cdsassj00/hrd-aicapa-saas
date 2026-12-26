import { PRODUCT_NAME } from '@/lib/brand';

/**
 * 제품 브랜드 마크 — 겹친 마름모(랜딩·파비콘과 같은 글리프).
 * 글자색(currentColor)을 따르므로 밝은 바탕·어두운 바탕 어디서나 한 색으로 보인다.
 */
export function BrandMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="currentColor" className={className} role="img" aria-label={PRODUCT_NAME}>
      <path fillRule="evenodd" d="M16 0 32 16 16 32 0 16ZM16 6 6 16 16 26 26 16ZM16 10 22 16 16 22 10 16Z" />
    </svg>
  );
}
