// 감독 화면 "모니터링 요약"의 초대·접속 표기.
// 초대 없이 여는 시험(공개 응시)에서 "5/0명" 처럼 보이지 않게 한다.

export function inviteLabel(invited: number): string {
  return invited > 0 ? `${invited}명` : '초대 없음';
}

export function joinLabel(joined: number, invited: number): string {
  if (invited <= 0) return `${joined}명`;
  return `${joined}/${invited}명 (${Math.round((joined / invited) * 100)}%)`;
}
