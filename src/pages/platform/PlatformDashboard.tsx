import { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Building2, Inbox, RefreshCw, Plus, LogIn, LogOut } from 'lucide-react';
import { format } from 'date-fns';

// operation_mode·대행 운영 RPC(0049)는 생성 타입(types.ts)에 아직 없다 — 타입 재생성 전까지 비타입 호출.
const db = supabase as unknown as SupabaseClient;
type ManagedOrg = { id: string; name: string };

const INQUIRY_STATUSES = ['신규', '상담중', '보류', '완료', '취소'];

type Org = { id: string; name: string; slug: string; status: string; created_at: string; operation_mode?: string | null };
type Inquiry = {
  id: string; company: string; contact_name: string | null; email: string | null; phone: string | null;
  inquiry_type: string | null; headcount: string | null; timeframe: string | null; source: string | null;
  message: string | null; status: string; created_at: string; org_id: string | null;
};

export default function PlatformDashboard() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { memberships, refreshMemberships, switchOrg } = useAuth();
  // 운영자 본인이 관리자로 들어가 있는 조직 — 여기만 운영 화면으로 바로 들어갈 수 있다.
  const adminOrgIds = new Set(memberships.filter(m => m.role === 'org_owner' || m.role === 'org_admin').map(m => m.orgId));
  const [busyOrg, setBusyOrg] = useState<string | null>(null);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [inquiries, setInquiries] = useState<Inquiry[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const [orgRes, inqRes] = await Promise.all([
      db.from('organizations').select('id, name, slug, status, created_at, operation_mode').order('created_at', { ascending: false }),
      supabase.from('inquiries').select('*').order('created_at', { ascending: false }),
    ]);
    if (orgRes.error) toast({ title: '조직 로드 실패', description: orgRes.error.message, variant: 'destructive' });
    if (inqRes.error) toast({ title: '문의 로드 실패', description: inqRes.error.message, variant: 'destructive' });
    setOrgs((orgRes.data as Org[]) || []);
    setInquiries((inqRes.data as Inquiry[]) || []);
    setLoading(false);
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  const updateStatus = async (id: string, status: string) => {
    const prev = inquiries;
    setInquiries(list => list.map(i => (i.id === id ? { ...i, status } : i)));
    const { error } = await supabase.from('inquiries').update({ status }).eq('id', id);
    if (error) {
      setInquiries(prev);
      toast({ title: '상태 변경 실패', description: error.message, variant: 'destructive' });
    }
  };

  // 승인 = 요청자 회사명으로 조직을 만들고 요청자를 소유자로 넣는다(0043).
  // 예전에는 상태 라벨만 바꿀 수 있어서, 승인해도 요청자는 계속 "조직 없음"이었다.
  const approve = async (i: Inquiry) => {
    const name = window.prompt(
      `${i.contact_name || i.email} 님을 관리자로 하는 조직을 개설합니다.\n조직명(회사·기관명)을 확인해 주세요.`,
      i.company === '(개인 가입자)' ? '' : i.company,
    );
    if (!name?.trim()) return;
    const { data, error } = await supabase.rpc('approve_inquiry', { _inquiry_id: i.id, _org_name: name.trim() });
    if (error) {
      toast({ title: '승인 실패', description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: '승인 완료', description: `"${(data as any)?.name ?? name}" 조직이 개설되었습니다. 요청자가 다시 로그인하면 관리자 화면으로 들어갑니다.` });
    void load();
  };

  // 계좌이체·별도 계약·보상 등 결제창 밖에서 판 응시권을 장부에 넣는다(0044). 음수는 회수.
  const grant = async (o: Org) => {
    const raw = window.prompt(`"${o.name}" 에 지급할 응시권 수량(명). 회수는 음수로 입력하세요.`, '10');
    const seats = Number(raw);
    if (!raw || !Number.isInteger(seats) || seats === 0) return;
    const note = window.prompt('메모(예: 계좌이체 입금 확인, 계약번호)', '') ?? '';
    const { data, error } = await supabase.rpc('grant_seats', { _org_id: o.id, _seats: seats, _note: note || null });
    if (error) {
      toast({ title: '지급 실패', description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: '응시권 반영', description: `${o.name}: ${seats > 0 ? '+' : ''}${seats}명분 → 잔액 ${data}명분` });
  };

  // ── 대행 운영(0049) ─────────────────────────────────────────────
  // 운영자가 그 조직의 운영 관리자 "구성원"이 되는 정식 경로. 권한은 여전히 멤버십 기준이다.
  const openOrg = async (orgId: string) => {
    await refreshMemberships();
    switchOrg(orgId);
    navigate('/admin');
  };

  const createManaged = async () => {
    const name = window.prompt('대행 운영할 고객사 이름(회사·기관명). 고객사는 계정이 필요 없습니다.', '');
    if (!name?.trim()) return;
    const note = window.prompt('메모(선택 — 예: 계약 내용, 담당자 연락처)', '') ?? '';
    const { data: raw, error } = await db.rpc('platform_create_managed_org', { _name: name.trim(), _note: note || null });
    const data = raw as ManagedOrg | null;
    if (error) {
      toast({ title: '조직 생성 실패', description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: '대행 운영 조직 생성', description: `"${data?.name ?? name}" — 응시권은 "응시권 지급"으로 넣어 주세요. 운영 화면으로 이동합니다.` });
    void load();
    if (data?.id) await openOrg(data.id);
  };

  const approveManaged = async (i: Inquiry) => {
    const name = window.prompt(
      `대행 운영으로 승인합니다. 요청자에게 관리자 계정을 주지 않고, 운영자(나)가 대신 운영합니다.\n조직명을 확인해 주세요.`,
      i.company === '(개인 가입자)' ? '' : i.company,
    );
    if (!name?.trim()) return;
    const { data: raw, error } = await db.rpc('approve_inquiry_managed', { _inquiry_id: i.id, _org_name: name.trim() });
    const data = raw as ManagedOrg | null;
    if (error) {
      toast({ title: '승인 실패', description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: '대행 운영 승인', description: `"${data?.name ?? name}" 조직이 개설되었습니다. 운영 화면으로 이동합니다.` });
    void load();
    if (data?.id) await openOrg(data.id);
  };

  const setOperator = async (o: Org, join: boolean) => {
    if (!join && !window.confirm(`"${o.name}" 운영 관리자에서 빠집니다. 고객사 데이터는 그대로 남습니다. 계속할까요?`)) return;
    setBusyOrg(o.id);
    const { data, error } = await db.rpc('platform_set_operator', { _org_id: o.id, _join: join, _note: null });
    setBusyOrg(null);
    if (error) {
      toast({ title: join ? '참여 실패' : '해제 실패', description: error.message, variant: 'destructive' });
      return;
    }
    if (join) {
      toast({ title: '운영자로 참여', description: `${o.name} 운영 화면으로 이동합니다. 고객사 관리자는 출입 이력을 볼 수 있습니다.` });
      await openOrg(o.id);
    } else {
      toast({ title: data === 'left' ? '운영자 해제' : '해제할 운영자 참여가 없습니다', description: o.name });
      await refreshMemberships();
    }
  };

  const newCount = inquiries.filter(i => i.status === '신규').length;

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border/60 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link to="/" className="text-muted-foreground hover:text-foreground"><ArrowLeft className="h-5 w-5" /></Link>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">플랫폼 관리</h1>
            <p className="text-xs text-muted-foreground">한국데이터사이언티스트협회(CDSA) · 운영자 전용</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => void createManaged()} className="gap-1.5">
            <Plus className="h-3.5 w-3.5" />대행 운영 조직 만들기
          </Button>
          <Button variant="outline" size="sm" onClick={load} disabled={loading} className="gap-1.5">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />새로고침
          </Button>
        </div>
      </header>

      <div className="p-6 grid grid-cols-2 gap-4 max-w-md">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground flex items-center gap-1.5"><Building2 className="h-3.5 w-3.5" />조직</CardTitle></CardHeader>
          <CardContent className="text-2xl font-bold">{orgs.length}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground flex items-center gap-1.5"><Inbox className="h-3.5 w-3.5" />신규 문의</CardTitle></CardHeader>
          <CardContent className="text-2xl font-bold">{newCount}<span className="text-sm font-normal text-muted-foreground"> / {inquiries.length}</span></CardContent>
        </Card>
      </div>

      <div className="px-6 pb-10">
        <Tabs defaultValue="inquiries">
          <TabsList>
            <TabsTrigger value="inquiries">도입 문의 ({inquiries.length})</TabsTrigger>
            <TabsTrigger value="orgs">조직 ({orgs.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="inquiries" className="mt-4">
            <Card>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>접수일</TableHead><TableHead>회사</TableHead><TableHead>담당자</TableHead>
                      <TableHead>연락처</TableHead><TableHead>유형</TableHead><TableHead>규모/시기</TableHead>
                      <TableHead>내용</TableHead><TableHead className="w-[130px]">상태</TableHead><TableHead>승인</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {inquiries.map(i => (
                      <TableRow key={i.id}>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{format(new Date(i.created_at), 'MM-dd HH:mm')}</TableCell>
                        <TableCell className="font-medium">{i.company}</TableCell>
                        <TableCell>{i.contact_name || '-'}</TableCell>
                        <TableCell className="text-xs">{i.email || i.phone || '-'}</TableCell>
                        <TableCell>{i.inquiry_type ? <Badge variant="outline">{i.inquiry_type}</Badge> : '-'}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{[i.headcount, i.timeframe].filter(Boolean).join(' / ') || '-'}</TableCell>
                        <TableCell className="max-w-[260px] truncate text-xs" title={i.message || ''}>{i.message || '-'}</TableCell>
                        <TableCell>
                          <Select value={INQUIRY_STATUSES.includes(i.status) ? i.status : '신규'} onValueChange={v => updateStatus(i.id, v)}>
                            <SelectTrigger className="h-8"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {INQUIRY_STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell>
                          {i.org_id
                            ? <span className="text-xs text-muted-foreground">개설됨 · {orgs.find(o => o.id === i.org_id)?.name ?? '조직'}</span>
                            : (
                              <div className="flex gap-1.5">
                                {i.inquiry_type?.includes('가입') && (
                                  <Button size="sm" className="h-8" onClick={() => void approve(i)}>승인</Button>
                                )}
                                <Button size="sm" variant="outline" className="h-8" onClick={() => void approveManaged(i)}
                                  title="요청자에게 관리자 계정을 주지 않고 내가 대신 운영">대행 승인</Button>
                              </div>
                            )}
                        </TableCell>
                      </TableRow>
                    ))}
                    {inquiries.length === 0 && !loading && (
                      <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground py-8">접수된 문의가 없습니다.</TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="orgs" className="mt-4">
            <Card>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>생성일</TableHead><TableHead>조직명</TableHead><TableHead>주소(slug)</TableHead><TableHead>상태</TableHead><TableHead>운영</TableHead><TableHead>응시권</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {orgs.map(o => (
                      <TableRow key={o.id}>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{format(new Date(o.created_at), 'yyyy-MM-dd')}</TableCell>
                        <TableCell className="font-medium">{o.name}</TableCell>
                        <TableCell className="text-xs font-mono text-muted-foreground">{o.slug}</TableCell>
                        <TableCell><Badge variant={o.status === 'active' ? 'default' : 'secondary'}>{o.status}</Badge></TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            {o.operation_mode === 'managed' && <Badge variant="outline">대행</Badge>}
                            {adminOrgIds.has(o.id) ? (
                              <>
                                <Button size="sm" className="h-8 gap-1" onClick={() => void openOrg(o.id)}><LogIn className="h-3.5 w-3.5" />운영 화면</Button>
                                <Button size="sm" variant="ghost" className="h-8 gap-1" disabled={busyOrg === o.id} onClick={() => void setOperator(o, false)}>
                                  <LogOut className="h-3.5 w-3.5" />해제
                                </Button>
                              </>
                            ) : (
                              <Button size="sm" variant="outline" className="h-8 gap-1" disabled={busyOrg === o.id} onClick={() => void setOperator(o, true)}>
                                <LogIn className="h-3.5 w-3.5" />운영자로 참여
                              </Button>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Button size="sm" variant="outline" className="h-8" onClick={() => void grant(o)}>응시권 지급</Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {orgs.length === 0 && !loading && (
                      <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground py-8">조직이 없습니다.</TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
