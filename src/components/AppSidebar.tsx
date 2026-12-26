import { useAuth } from '@/contexts/AuthContext';
import { NavLink } from '@/components/NavLink';
import { cn } from '@/lib/utils';
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent,
  SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar,
} from '@/components/ui/sidebar';
import {
  BookOpen, ClipboardList, Monitor, Users, BarChart3, type LucideIcon,
  AlertTriangle, Home, LayoutDashboard, CheckSquare, UserCog, Settings, ScanFace, Video, Shield, CreditCard, ArrowUpRight, PanelLeft,
} from 'lucide-react';

type Item = { title: string; url: string; icon: LucideIcon };
type Group = { label: string; items: Item[] };

// 역할별 메뉴. 관리자는 업무 흐름(출제·운영 → 채점·결과 → 조직) 순으로 묶는다.
const menuConfig: Record<string, Group[]> = {
  applicant: [
    { label: '응시자', items: [{ title: '마이페이지', url: '/applicant', icon: Home }] },
  ],
  examiner: [
    { label: '감독', items: [
      { title: '실시간 모니터링', url: '/examiner/monitor', icon: Monitor },
      { title: '이벤트 로그', url: '/examiner/events', icon: AlertTriangle },
    ] },
  ],
  org_admin: [
    { label: '', items: [
      { title: '대시보드', url: '/admin', icon: LayoutDashboard },
    ] },
    { label: '출제 · 운영', items: [
      { title: '시험 관리', url: '/admin/exams', icon: ClipboardList },
      { title: '문제은행', url: '/admin/questions', icon: BookOpen },
      { title: '실시간 모니터링', url: '/examiner/monitor', icon: Monitor },
      { title: '이벤트 로그', url: '/examiner/events', icon: AlertTriangle },
      { title: '녹화 조회', url: '/admin/recordings', icon: Video },
    ] },
    { label: '채점 · 결과', items: [
      { title: '채점 관리', url: '/admin/grading', icon: CheckSquare },
      { title: '인증자 DB', url: '/admin/certifications', icon: Users },
      { title: '통계', url: '/admin/stats', icon: BarChart3 },
    ] },
    { label: '조직', items: [
      { title: '멤버 · 초대', url: '/admin/members', icon: UserCog },
      { title: '구독 · 결제', url: '/admin/billing', icon: CreditCard },
      { title: '시스템 설정', url: '/admin/settings', icon: Settings },
    ] },
    { label: '도구', items: [
      { title: '얼굴 대조 테스트', url: '/admin/face-compare-test', icon: ScanFace },
    ] },
  ],
  viewer: [
    { label: '조회', items: [
      { title: '인증자 조회', url: '/admin/certifications', icon: Users },
      { title: '통계', url: '/admin/stats', icon: BarChart3 },
    ] },
  ],
};

function MenuGroup({ group, collapsed }: { group: Group; collapsed: boolean }) {
  return (
    <SidebarGroup className="px-4 py-0">
      {!collapsed && group.label && (
        <SidebarGroupLabel className="mt-3 h-8 px-3 text-[13px] font-medium text-muted-foreground">
          {group.label}
        </SidebarGroupLabel>
      )}
      <SidebarGroupContent>
        <SidebarMenu className="gap-0.5">
          {group.items.map((item) => (
            <SidebarMenuItem key={item.url + item.title}>
              <SidebarMenuButton asChild tooltip={item.title} className="h-9 rounded-[7px] px-3 transition-colors">
                <NavLink
                  to={item.url}
                  end={item.url === '/applicant' || item.url === '/admin'}
                  className="gap-3 text-sidebar-foreground hover:bg-accent hover:text-foreground"
                  activeClassName="bg-sidebar-accent font-semibold text-sidebar-accent-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                >
                  <item.icon className="!h-[18px] !w-[18px] shrink-0" strokeWidth={1.7} />
                  {!collapsed && <span className="text-[14px]">{item.title}</span>}
                </NavLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

export function AppSidebar() {
  const { role, isPlatformAdmin } = useAuth();
  const { state, toggleSidebar } = useSidebar();
  const collapsed = state === 'collapsed';
  // org_owner 는 org_admin 의 메뉴를 그대로 쓴다(권한도 포함 관계).
  const menuRole = role === 'org_owner' ? 'org_admin' : role;
  const groups = menuConfig[menuRole] || [];

  return (
    // 머리띠(70px) 아래에서 시작한다
    <Sidebar collapsible="icon" className="bottom-0 top-[70px] h-auto">
      <SidebarContent className="gap-0 py-5">
        {groups.map((g, i) => <MenuGroup key={g.label || i} group={g} collapsed={collapsed} />)}
        {isPlatformAdmin && (
          <MenuGroup collapsed={collapsed} group={{ label: '플랫폼', items: [{ title: '플랫폼 관리', url: '/platform', icon: Shield }] }} />
        )}
      </SidebarContent>
      <SidebarFooter className="mx-4 gap-0.5 border-t px-0 py-3">
        {/* 관리자가 응시자 화면을 직접 체험(테스트 모드 회차는 응시권 차감 없음) */}
        {menuRole === 'org_admin' && (
          <NavLink
            to="/applicant"
            title="응시자 화면 체험"
            className={cn('flex h-9 items-center gap-2 rounded-[7px] px-3 text-[13.5px] text-muted-foreground hover:bg-accent hover:text-foreground', collapsed && 'justify-center px-0')}
          >
            {!collapsed && '응시자 화면 체험'}
            <ArrowUpRight className="h-4 w-4 shrink-0" strokeWidth={1.7} />
          </NavLink>
        )}
        <button
          type="button"
          data-sidebar="trigger"
          onClick={toggleSidebar}
          title={collapsed ? '메뉴 펼치기' : '메뉴 접기'}
          aria-label={collapsed ? '메뉴 펼치기' : '메뉴 접기'}
          className={cn('hidden h-9 items-center gap-2 rounded-[7px] px-3 text-[13.5px] text-muted-foreground hover:bg-accent hover:text-foreground md:flex', collapsed && 'justify-center px-0')}
        >
          {!collapsed && '메뉴 접기'}
          <PanelLeft className="h-4 w-4 shrink-0" strokeWidth={1.7} />
        </button>
      </SidebarFooter>
    </Sidebar>
  );
}
