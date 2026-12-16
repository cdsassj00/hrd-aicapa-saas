// 공개 체험 여부 — 실제 화면 코드가 체험일 때만 다르게 행동할 곳(감독 장치·제출)을 고른다.
import { createContext, useContext } from 'react';

export const DemoModeContext = createContext<false | 'applicant' | 'admin'>(false);
export const useDemoMode = () => useContext(DemoModeContext);
