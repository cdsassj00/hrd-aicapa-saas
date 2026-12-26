import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

declare global {
  interface Window { __fitViewport?: (path: string) => void }
}

/** 앱 안에서 주소가 바뀌면 휴대폰 배치 폭을 다시 정한다. 규칙은 index.html 한 곳에만 있다. */
export function useViewportFit() {
  const { pathname } = useLocation();
  useEffect(() => { window.__fitViewport?.(pathname); }, [pathname]);
}
