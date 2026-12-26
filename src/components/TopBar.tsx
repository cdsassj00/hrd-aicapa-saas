import { useAuth } from '@/contexts/AuthContext';
import { UserRole } from '@/types';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { LogOut, Moon, Sun, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useNavigate } from 'react-router-dom';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { useTheme } from '@/hooks/useTheme';
import { BrandMark } from '@/components/BrandMark';
import { SidebarTrigger } from '@/components/ui/sidebar';

const roleLabels: Record<UserRole, string> = {
  org_owner: '소유자',
  org_admin: '관리자',
  examiner: '감독관',
  applicant: '응시자',
  viewer: '조회자',
};

export function TopBar() {
  const { user, role, activeOrg, activeOrgId, memberships, switchOrg, signOut } = useAuth();
  const navigate = useNavigate();
  const { settings } = useSiteSettings();
  const { theme, toggle } = useTheme();

  // 조직 목록은 중복 제거 — 한 조직에서 복수 역할을 가지면 행이 여러 개다
  const orgs = Array.from(
    new Map(memberships.map(m => [m.orgId, m])).values()
  );

  const handleSignOut = async () => {
    await signOut();
    navigate('/login');
  };

  /** 조직 전환은 UI 필터일 뿐 권한 경계가 아니다 —
   *  실제 접근 판정은 매 쿼리마다 DB 의 RLS 가 한다. */
  const handleOrgChange = (orgId: string) => {
    switchOrg(orgId);
    navigate('/');
  };

  return (
    <header className="sticky top-0 z-30 flex h-[70px] shrink-0 items-center justify-between gap-4 border-b bg-background px-5 md:px-[30px]">
      <div className="flex min-w-0 items-center gap-3">
        {/* 넓은 화면에서는 왼쪽 메뉴 아래의 '메뉴 접기'를 쓴다 */}
        <SidebarTrigger className="-ml-1 h-9 w-9 md:hidden" />
        <BrandMark size={24} className="shrink-0" />
        <span className="shrink-0 text-[20px] font-bold tracking-[-0.045em]">{settings.title}</span>
        {activeOrg && (
          <>
            <span className="ml-1.5 h-6 w-px shrink-0 bg-border" aria-hidden />
            {orgs.length > 1 ? (
              <Select value={activeOrgId ?? undefined} onValueChange={handleOrgChange}>
                <SelectTrigger aria-label="조직 바꾸기" className="ml-1 h-9 w-[200px] border-transparent text-[15px] font-semibold hover:border-input">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {orgs.map(o => (
                    <SelectItem key={o.orgId} value={o.orgId}>{o.orgName}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <span className="ml-1 truncate text-[15px] font-semibold">{activeOrg.orgName}</span>
            )}
            {role && <span className="hidden shrink-0 text-[13px] text-muted-foreground sm:inline">{roleLabels[role]}</span>}
          </>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <span className="mr-1 hidden items-center gap-2 text-[14px] sm:flex">
          <User className="h-[18px] w-[18px] text-muted-foreground" strokeWidth={1.7} />
          {user?.name || '사용자'}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="h-9 w-9 text-muted-foreground"
          onClick={toggle}
          aria-label={theme === 'dark' ? '라이트 모드로 전환' : '다크 모드로 전환'}
          title={theme === 'dark' ? '라이트 모드' : '다크 모드'}
        >
          {theme === 'dark' ? <Sun strokeWidth={1.7} /> : <Moon strokeWidth={1.7} />}
        </Button>
        <Button variant="ghost" size="icon" className="h-9 w-9 text-muted-foreground" onClick={handleSignOut} aria-label="로그아웃" title="로그아웃">
          <LogOut strokeWidth={1.7} />
        </Button>
      </div>
    </header>
  );
}
