import { PageHeader } from '@/components/PageHeader';
import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Checkbox } from '@/components/ui/checkbox';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { QuestionDifficulty, QuestionType } from '@/types';
import { Plus, Pencil, Trash2, Search, Paperclip, Upload, Download, Loader2, FileDown, Info, Copy, Check, FileJson, Eye, ArrowUp, ArrowDown, ArrowUpDown, Sparkles, ChevronDown } from 'lucide-react';
import SingleQuestionPreviewDialog from '@/components/question-bank/SingleQuestionPreviewDialog';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { logQuestionChange, logQuestionChanges } from '@/lib/questionLog';
import { useToast } from '@/hooks/use-toast';
import { QuestionEditDialog } from '@/components/question-bank/QuestionEditDialog';
import { QuestionSetUploadDialog } from '@/components/question-bank/QuestionSetUploadDialog';
import { AiGenerateDialog } from '@/components/question-bank/AiGenerateDialog';
import { SetManageSection } from '@/components/question-bank/SetManageSection';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { downloadTemplate, parseFile, buildAnswerKey, mergeAnswerKey } from '@/lib/questionBulkUpload';
import {
  difficultyLabels,
  difficultyColors,
  questionTypeLabels,
  questionTypeColors,
} from '@/components/question-bank/questionTypes';
import { TagFilterPopover, collectTagStats } from '@/components/question-bank/TagControls';
import { AXIS_LABELS, AXIS_ORDER, SECTOR_LABELS, type CompetencyCode, type Sector } from '@/lib/questionTaxonomy';
import { normalizeQuestion } from '@/lib/questionBankRow';
import { toCompositionItem } from '@/lib/questionComposition';
import { syncCompetenciesForRows } from '@/lib/questionClassification';

const defaultNewQuestion = {
  competencyCodes: [] as CompetencyCode[],
  sector: 'common' as Sector,
  max_score: 10,
  type: 'essay' as QuestionType,
  difficulty: 'medium',
  tags: [],
  order_num: 1,
  options: null,
  correct_answer: null,
  allow_file_upload: false,
  attachments: [],
  content: '',
};

// 컴포넌트 외부에 정의 — 부모 리렌더 시 타입 재생성으로 인한 헤더 버튼 remount 방지
const SortBtn = ({ k, label, sortKey, sortDir, onToggle }: {
  k: string; label: string; sortKey: string | null; sortDir: 'asc' | 'desc'; onToggle: (k: string) => void;
}) => (
  <button onClick={() => onToggle(k)} className="inline-flex items-center gap-1 hover:text-foreground text-[12px] font-medium">
    {label}
    {sortKey === k ? (
      sortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />
    ) : (
      <ArrowUpDown className="h-3 w-3 opacity-40" />
    )}
  </button>
);

const SECTOR_ORDER: Sector[] = ['common', 'public', 'private'];

export default function QuestionBankPage() {
  const [questions, setQuestions] = useState<any[]>([]);
  const [axisFilter, setAxisFilter] = useState<string>('all');
  const [sectorFilter, setSectorFilter] = useState<string>('all');
  const [diffFilter, setDiffFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [searchText, setSearchText] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [editQ, setEditQ] = useState<any>({});
  const [bulkUploading, setBulkUploading] = useState(false);
  const [setUploadOpen, setSetUploadOpen] = useState(false);
  const [aiGenOpen, setAiGenOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletingBulk, setDeletingBulk] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [copiedGuide, setCopiedGuide] = useState(false);
  const [copiedTpl, setCopiedTpl] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [tab, setTab] = useState<'bank' | 'sets'>('bank');
  const [setRefreshKey, setSetRefreshKey] = useState(0);
  const [previewQ, setPreviewQ] = useState<any | null>(null);
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const { toast } = useToast();
  const { activeOrgId, isPlatformAdmin } = useAuth();

  const GUIDE_TEXT = `[문제은행 업로드 형식 안내]

■ 역량 (권장): 6대 역량 코드를 쉼표로 구분, 최대 3개(첫 번째가 주 역량) — CAP.A | CAP.B | CAP.C | CAP.D | CAP.E | CAP.F | LIT
■ 분야 (선택): 공통 | 공공 | 민간 (비우면 태그의 공공·민간, 없으면 공통)
■ 난이도 (필수): 상 | 중 | 하
■ 유형 (필수): 서술형 | 단답형 | 객관식 | 실기형 | 작업형
■ 배점: 숫자 (기본 10)
■ 태그: 쉼표 구분 (예: AI,학습,딥러닝)
■ 파일업로드허용: O 또는 비워둠
■ 보기1~5: 객관식일 때만 작성 (최소 2개)
■ 정답: 객관식→보기 번호(1~5), 단답형→정답 텍스트

[컬럼 순서]
문제코드 | 역량 | 분야 | 난이도 | 유형 | 문제내용 | 배점 | 태그 | 파일업로드허용 | 보기1 | 보기2 | 보기3 | 보기4 | 보기5 | 정답 | 첨부파일URL`;

  const handleCopyGuide = async () => {
    await navigator.clipboard.writeText(GUIDE_TEXT);
    setCopiedGuide(true);
    setTimeout(() => setCopiedGuide(false), 2000);
  };

  // ── JSON 업로드용 빈 템플릿 & AI 생성 프롬프트 ──
  const SET_JSON_TEMPLATE = `{
  "version": 1,
  "sets": [
    {
      "title": "세트 제목",
      "difficulty": "medium",
      "tags": ["민간"],
      "order_num": 1,
      "scenario": "시나리오 설명. 데이터는 csv 코드블록(삼중 백틱)으로 본문에 인라인하거나, attachment_refs로 파일 첨부.",
      "questions": [
        {
          "content": "문항 지문",
          "type": "work_based",
          "competency": ["CAP.E"],
          "sector": "private",
          "difficulty": "medium",
          "max_score": 100,
          "allow_file_upload": true,
          "tags": ["민간"],
          "submission_slots": [
            { "id": "slot_1", "type": "number", "label": "(1) ...", "max_score": 60, "required": true, "auto_grade": "numeric", "tolerance": 0, "correct_answer": 0, "rubric": "정확히 일치" },
            { "id": "submission_file", "type": "file", "label": "(2) 산출물", "max_score": 40, "required": true, "accept": ".md,.csv,.xlsx", "auto_grade": "none", "max_size_mb": 10, "rubric": "..." }
          ]
        }
      ]
    }
  ],
  "standalone": [
    {
      "content": "단독 객관식 예시",
      "type": "multiple_choice",
      "competency": ["CAP.E"],
      "sector": "private",
      "difficulty": "easy",
      "max_score": 10,
      "allow_file_upload": false,
      "tags": ["민간"],
      "options": [
        { "id": "a", "text": "보기1", "is_correct": false },
        { "id": "b", "text": "보기2(정답)", "is_correct": true }
      ],
      "correct_answer": "보기2(정답)"
    }
  ]
}`;

  const JSON_PROMPT = `아래 스키마로 "AI 활용 역량평가" 문제를 만들어 JSON만 출력하라(설명·마크다운 금지).

[최상위] { "version":1, "sets":[...], "standalone":[...] }  // 단일문제=standalone, 시나리오+하위문항=sets
[type] multiple_choice | short_answer | essay | file_upload | work_based
[competency] CAP.A 자기주도 과업완수 | CAP.B 과업 구조화 | CAP.C 업무 자동화 | CAP.D 산출물 재현·변환 | CAP.E 비판적 검증 | CAP.F 전략기획·커뮤니케이션 | LIT AI 리터러시 — 문항마다 1~3개, 첫 번째가 주 역량
[sector] common(공통) | public(공공) | private(민간)
[difficulty] easy | medium | hard
[submission_slots] 있으면 슬롯 max_score 합 = 문항 max_score
  슬롯 type: number|text|long_text|url|file
  자동채점: auto_grade "numeric"(tolerance) | "exact" | "none". numeric/exact는 correct_answer 필수(결정적 정답).
[데이터분석] 시나리오에 데이터를 csv 코드블록으로 인라인하고, 단답 슬롯 correct_answer를 실제 계산해 채워라.

내가 만들려는 문제:
〔여기에 자연어로: 주제/직무, 섹터(공공/민간), 난이도, 문항수, 자동채점 여부〕`;

  const handleCopyTpl = async () => {
    await navigator.clipboard.writeText(SET_JSON_TEMPLATE);
    setCopiedTpl(true); setTimeout(() => setCopiedTpl(false), 2000);
  };
  const handleCopyPrompt = async () => {
    await navigator.clipboard.writeText(JSON_PROMPT);
    setCopiedPrompt(true); setTimeout(() => setCopiedPrompt(false), 2000);
  };
  const downloadJsonTemplate = () => {
    const blob = new Blob([SET_JSON_TEMPLATE], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '문제_템플릿.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const handleExportXlsx = () => {
    const headers = ['문제코드', '역량', '분야', '카테고리', '등급', '난이도', '유형', '문제내용', '배점', '태그', '파일업로드허용', '보기1', '보기2', '보기3', '보기4', '보기5', '정답'];
    const gradeMap: Record<string, string> = { green: '그린', blue: '블루', black: '블랙', '전문인재': '전문인재' };
    const diffMap: Record<string, string> = { easy: '하', medium: '중', hard: '상' };
    const typeMap: Record<string, string> = { essay: '서술형', short_answer: '단답형', multiple_choice: '객관식', file_upload: '실기형', work_based: '작업형' };
    const rows = filtered.map(q => {
      const opts = (q.options as any[]) || [];
      return [
        q.code || '', (q.competencyCodes || []).join(', '), q.sector ? SECTOR_LABELS[q.sector as Sector] : '',
        q.category, gradeMap[q.grade] || '', diffMap[q.difficulty] || q.difficulty,
        typeMap[q.type] || q.type, q.content, q.max_score,
        (q.tags || []).join(','), q.allow_file_upload ? 'O' : '',
        opts[0]?.text || '', opts[1]?.text || '', opts[2]?.text || '', opts[3]?.text || '', opts[4]?.text || '',
        q.correct_answer || '',
      ];
    });
    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    ws['!cols'] = [{ wch: 12 }, { wch: 16 }, { wch: 8 }, { wch: 14 }, { wch: 8 }, { wch: 8 }, { wch: 8 }, { wch: 40 }, { wch: 6 }, { wch: 15 }, { wch: 12 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 8 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '문제은행');
    XLSX.writeFile(wb, `문제은행_${filtered.length}건.xlsx`);
  };

  // JSON 도움말 팝오버(단독·세트 공용): 빈 템플릿 복사/다운로드 + AI 프롬프트 복사
  const jsonHelp = (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="text-[13px] gap-1 text-muted-foreground">
          <Info className="h-3.5 w-3.5" />JSON 도움말
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[460px] p-0" align="end">
        <div className="flex items-center justify-between px-3 py-2 border-b">
          <span className="text-[13px] font-medium">JSON 템플릿 &amp; AI 프롬프트</span>
          <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1" onClick={downloadJsonTemplate}>
            <Download className="h-3 w-3" />템플릿 .json
          </Button>
        </div>
        <div className="px-3 py-2 border-b flex items-center justify-between">
          <span className="text-[12px] text-muted-foreground">① 빈 템플릿(직접 작성용)</span>
          <Button variant="ghost" size="sm" className="h-7 text-[11px] gap-1" onClick={handleCopyTpl}>
            {copiedTpl ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}{copiedTpl ? '복사됨' : '복사'}
          </Button>
        </div>
        <div className="px-3 py-2 flex items-center justify-between">
          <span className="text-[12px] text-muted-foreground">② AI로 생성 — ChatGPT/Claude에 붙여넣기</span>
          <Button variant="ghost" size="sm" className="h-7 text-[11px] gap-1" onClick={handleCopyPrompt}>
            {copiedPrompt ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}{copiedPrompt ? '복사됨' : '복사'}
          </Button>
        </div>
        <div className="p-3 text-[11px] leading-relaxed whitespace-pre-wrap font-mono text-muted-foreground select-all max-h-[280px] overflow-y-auto border-t">
          {JSON_PROMPT}
        </div>
      </PopoverContent>
    </Popover>
  );

  useEffect(() => { fetchQuestions(); }, []);

  const fetchQuestions = async () => {
    const { data } = await supabase
      .from('questions')
      .select('*, question_competencies(weight, competencies(name, code))')
      .order('created_at', { ascending: false });
    if (data) setQuestions(data.map(normalizeQuestion));
  };

  // 비활성 공용(플랫폼) 문항은 플랫폼 관리자에게만 보인다. 조직 자기 문항은 비활성이어도 보이고 배지가 붙는다.
  const visibleQuestions = useMemo(
    () => questions.filter(q => isPlatformAdmin || !(q.org_id == null && q.is_active === false)),
    [questions, isPlatformAdmin],
  );
  // 플랫폼 관리자 또는 현재 조직 자기 문항만 수정·삭제할 수 있다(RLS). 목록에는 다른 조직·라이선스 문항도 섞여 있으므로 활성 조직으로 좁힌다.
  const canManage = useCallback((q: any) => isPlatformAdmin || (activeOrgId != null && q.org_id === activeOrgId), [isPlatformAdmin, activeOrgId]);
  const compositionById = useMemo(
    () => new Map(visibleQuestions.map(q => [q.id as string, toCompositionItem(q)])),
    [visibleQuestions],
  );

  // 태그 통계는 단독 문제(문제은행 탭 대상)만 기준으로 집계
  const standaloneQuestions = useMemo(() => visibleQuestions.filter(q => !q.set_id), [visibleQuestions]);
  const tagStats = useMemo(
    () => collectTagStats(standaloneQuestions.map(q => ({ tags: q.viewTags }))),
    [standaloneQuestions],
  );

  const filtered = useMemo(() => {
    const search = searchText.toLowerCase();
    return visibleQuestions.filter(q => {
      if (q.set_id) return false;
      const item = compositionById.get(q.id);
      if (axisFilter !== 'all') {
        if (axisFilter === 'unclassified') { if (item?.axis && item?.sector) return false; }
        else if (item?.axis !== axisFilter) return false;
      }
      if (sectorFilter !== 'all' && item?.sector !== sectorFilter) return false;
      if (diffFilter !== 'all' && q.difficulty !== diffFilter) return false;
      if (typeFilter !== 'all' && q.type !== typeFilter) return false;
      if (tagFilter.length > 0) {
        const qTags = (q.viewTags || []) as string[];
        if (!tagFilter.some(t => qTags.includes(t))) return false;
      }
      if (search && !q.content.toLowerCase().includes(search) &&
          !(q.code || '').toLowerCase().includes(search) &&
          !(q.viewTags || []).some((t: string) => t.toLowerCase().includes(search))) return false;
      return true;
    });
  }, [visibleQuestions, compositionById, axisFilter, sectorFilter, diffFilter, typeFilter, tagFilter, searchText]);

  const diffOrder: Record<string, number> = { easy: 1, medium: 2, hard: 3 };
  const sorted = useMemo(() => {
    if (!sortKey) return filtered;
    const getSortValue = (q: any, key: string): any => {
      switch (key) {
        case 'type': return questionTypeLabels[q.type as QuestionType] || q.type || '';
        case 'axis': {
          const axis = compositionById.get(q.id)?.axis;
          return axis ? AXIS_ORDER.indexOf(axis) + 1 : 99;
        }
        case 'sector': {
          const sector = compositionById.get(q.id)?.sector;
          return sector ? SECTOR_ORDER.indexOf(sector) + 1 : 99;
        }
        case 'difficulty': return diffOrder[q.difficulty] || 99;
        case 'content': return (q.content || '').toLowerCase();
        case 'tags': return ((q.viewTags || []) as string[]).join(',').toLowerCase();
        case 'max_score': return q.max_score || 0;
        case 'created_at': return new Date(q.created_at).getTime();
        case 'code': return q.code || '';
        default: return '';
      }
    };
    return [...filtered].sort((a, b) => {
      const va = getSortValue(a, sortKey);
      const vb = getSortValue(b, sortKey);
      if (va < vb) return sortDir === 'asc' ? -1 : 1;
      if (va > vb) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });
  }, [filtered, sortKey, sortDir, compositionById]);

  const toggleSort = useCallback((key: string) => {
    setSortKey(prevKey => {
      if (prevKey !== key) {
        setSortDir('asc');
        return key;
      }
      // 동일 키: asc → desc → 해제
      let nextKey: string | null = key;
      setSortDir(prevDir => {
        if (prevDir === 'asc') return 'desc';
        nextKey = null;
        return 'asc';
      });
      return nextKey;
    });
  }, []);

  const renderSort = (k: string, label: string) => (
    <SortBtn k={k} label={label} sortKey={sortKey} sortDir={sortDir} onToggle={toggleSort} />
  );

  // 페이지네이션
  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  useEffect(() => { if (page > totalPages) setPage(1); }, [totalPages, page]);
  useEffect(() => { setPage(1); }, [axisFilter, sectorFilter, diffFilter, typeFilter, tagFilter, searchText, sortKey, sortDir, pageSize]);
  const paged = useMemo(() => sorted.slice((page - 1) * pageSize, page * pageSize), [sorted, page, pageSize]);

  const selectable = useMemo(() => filtered.filter(canManage), [filtered, canManage]);
  const allFilteredSelected = selectable.length > 0 && selectable.every(q => selectedIds.has(q.id));

  // 목록·권한이 바뀌면 관리할 수 없게 된 문항은 선택에서 뺀다.
  useEffect(() => {
    const manageable = new Set(questions.filter(canManage).map(q => q.id as string));
    setSelectedIds(prev => {
      const next = new Set(Array.from(prev).filter(id => manageable.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [questions, canManage]);

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds(prev => {
        const next = new Set(prev);
        selectable.forEach(q => next.delete(q.id));
        return next;
      });
    } else {
      setSelectedIds(prev => {
        const next = new Set(prev);
        selectable.forEach(q => next.add(q.id));
        return next;
      });
    }
  };

  const handleDelete = async (id: string) => {
    const { data, error } = await supabase.from('questions').delete().eq('id', id).select('id');
    if (error) {
      toast({ title: '삭제 실패', description: error.message, variant: 'destructive' });
      return;
    }
    if ((data?.length ?? 0) < 1) {
      toast({ title: '삭제되지 않음', description: '일부 문항은 권한이 없어 삭제되지 않았습니다.', variant: 'destructive' });
      return;
    }
    await logQuestionChange(id, 'deleted');
    setSelectedIds(prev => { const next = new Set(prev); next.delete(id); return next; });
    fetchQuestions();
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setDeletingBulk(true);
    try {
      // 삭제 시점에도 관리 가능한 문항만 대상으로 한다(공용 문항은 RLS로 0행이 조용히 지워지지 않음).
      const manageable = new Set(questions.filter(canManage).map(q => q.id as string));
      const ids = Array.from(selectedIds).filter(id => manageable.has(id));
      if (ids.length === 0) { setDeleteDialogOpen(false); setDeletingBulk(false); setSelectedIds(new Set()); return; }
      // 삭제 로그는 한 번의 사용자 확인 + 한 번의 일괄 insert로 처리한다.
      // 기존처럼 문항 수만큼 병렬 getUser/insert를 실행하면 auth-token lock 충돌로 삭제가 시작되기 전에 실패할 수 있다.
      // URL 길이 제한 회피를 위해 100개씩 나눠 삭제. 실제로 지워진 행만 센다(RLS 가 막으면 0행이 오류 없이 반환됨).
      const BATCH = 100;
      const deletedIds: string[] = [];
      try {
        for (let i = 0; i < ids.length; i += BATCH) {
          const chunk = ids.slice(i, i + BATCH);
          const { data, error } = await supabase.from('questions').delete().in('id', chunk).select('id');
          if (error) throw error;
          deletedIds.push(...(data || []).map((r: { id: string }) => r.id));
        }
      } finally {
        if (deletedIds.length > 0) await logQuestionChanges(deletedIds, 'deleted');
      }
      if (deletedIds.length < ids.length) {
        toast({
          title: `${deletedIds.length}/${ids.length}개만 삭제됨`,
          description: '일부 문항은 권한이 없어 삭제되지 않았습니다.',
          variant: 'destructive',
        });
      } else {
        toast({ title: `${deletedIds.length}개 문제 삭제 완료` });
      }
      setSelectedIds(new Set());
      fetchQuestions();
    } catch (err: any) {
      toast({ title: '삭제 실패', description: err.message, variant: 'destructive' });
    } finally {
      setDeletingBulk(false);
      setDeleteDialogOpen(false);
    }
  };

  const handleBulkUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    if (!activeOrgId) {
      toast({ title: '조직 미선택', description: '상단에서 조직을 선택한 뒤 다시 시도하세요.', variant: 'destructive' });
      e.target.value = '';
      return;
    }
    setBulkUploading(true);
    try {
      const parsed = await parseFile(file);
      const allNotes = ((parsed as any)._warnings as string[] | undefined) ?? [];
      const skippedRows = (((parsed as any)._rowErrors as string[] | undefined) ?? []).length;
      const warnCount = allNotes.length - skippedRows;

      // 새 스키마(points + answer_key jsonb + code 컬럼)로 매핑.
      // tags/options/correct_answer/allow_file_upload 와 분류 meta 는 answer_key 안에.
      // 옛 파일의 category/grade 는 값이 있을 때만 남긴다(덮어쓰기에서 기존 값을 지우지 않도록).
      const toRow = (q: typeof parsed[number]) => ({
        code: q.code || null,
        type: q.type,
        content: q.content,
        difficulty: q.difficulty as any,
        points: q.max_score,
        attachments: (q.attachments || []) as any,
        answer_key: buildAnswerKey(q) as any,
      });

      // Split rows by code presence and look up existing codes for overwrite
      const withCode = parsed.filter(q => q.code);
      const codes = Array.from(new Set(withCode.map(q => q.code!) ));
      let existingByCode = new Map<string, { id: string; answer_key: Record<string, any> | null }>();
      if (codes.length > 0) {
        const { data: existing, error: lookupErr } = await supabase
          .from('questions')
          .select('id, code, answer_key')
          .eq('org_id', activeOrgId)
          .in('code', codes);
        if (lookupErr) throw lookupErr;
        existingByCode = new Map((existing || []).filter(e => e.code).map(e => [e.code as string, { id: e.id as string, answer_key: (e.answer_key ?? null) as Record<string, any> | null }]));
      }

      const insertRows: any[] = [];
      const insertCodes: CompetencyCode[][] = [];
      const updates: { id: string; row: any; codes: CompetencyCode[] }[] = [];
      for (const q of parsed) {
        const row = toRow(q);
        const hit = q.code ? existingByCode.get(q.code) : undefined;
        if (hit) {
          updates.push({ id: hit.id, row: { ...row, answer_key: mergeAnswerKey(hit.answer_key, q) }, codes: q.competencyCodes });
        } else {
          insertRows.push({ ...row, org_id: activeOrgId, visibility: 'org' });
          insertCodes.push(q.competencyCodes);
        }
      }

      // 역량 연결은 저장이 끝난 뒤에 맞춘다. 실패해도 업로드는 중단하지 않고 한 번만 알린다.
      // 역량 칸이 빈 행은 기존 연결을 건드리지 않는다.
      const syncWarnings: string[] = [];

      if (insertRows.length > 0) {
        const { data: inserted, error } = await supabase.from('questions').insert(insertRows).select('id');
        if (error) throw error;
        const w = await syncCompetenciesForRows(supabase, (inserted || []).map((r: { id: string }) => r.id), insertCodes);
        if (w) syncWarnings.push(w);
      }
      let updatedCount = 0;
      let unconfirmedUpdates = 0;
      for (const u of updates) {
        const { data: upd, error } = await supabase.from('questions').update(u.row).eq('id', u.id).select('id');
        if (error) throw error;
        if ((upd?.length ?? 0) < 1) { unconfirmedUpdates++; continue; }
        updatedCount++;
        const w = await syncCompetenciesForRows(supabase, [u.id], [u.codes]);
        if (w) syncWarnings.push(w);
      }

      fetchQuestions();
      const parts = [
        insertRows.length > 0 ? `신규 ${insertRows.length}개` : '',
        updatedCount > 0 ? `덮어쓰기 ${updatedCount}개` : '',
      ].filter(Boolean).join(' / ') || '0개';
      toast({
        title: `일괄 등록 완료 — ${parts}`,
        description: [
          skippedRows > 0 ? `${skippedRows}개 행 건너뜀` : '',
          warnCount > 0 ? `${warnCount}건 경고` : '',
          unconfirmedUpdates > 0 ? `${unconfirmedUpdates}개 덮어쓰기 실패(권한 없음)` : '',
        ].filter(Boolean).join(' · ') || undefined,
      });
      if (syncWarnings.length > 0) {
        toast({
          title: '역량 연결 일부 실패',
          description: syncWarnings.join(' / '),
          variant: 'destructive',
        });
      }

    } catch (err: any) {
      toast({ title: '일괄 등록 실패', description: err.message, variant: 'destructive' });
    } finally {
      setBulkUploading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div>
            <div className="text-[12px] font-medium text-muted-foreground">출제 · 운영</div>
            <h1 className="mt-0.5 text-[22px] font-semibold leading-tight tracking-tight">문제은행</h1>
          </div>
          <Tabs value={tab} onValueChange={(v) => setTab(v as 'bank' | 'sets')}>
            <TabsList className="h-8">
              <TabsTrigger value="bank" className="text-[12px] h-7">문제은행 (단독)</TabsTrigger>
              <TabsTrigger value="sets" className="text-[12px] h-7">세트 관리</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <div className="flex items-center gap-2">
          {tab === 'bank' && selectedIds.size > 0 && (
            <Button variant="destructive" size="sm" className="text-[12px] gap-1" onClick={() => setDeleteDialogOpen(true)}>
              <Trash2 className="h-3.5 w-3.5" />선택 삭제 ({selectedIds.size})
            </Button>
          )}
          {tab === 'bank' && <>
            <span className="text-[12px] text-muted-foreground mr-1">{filtered.length}개 문제</span>
            <input ref={fileInputRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={handleBulkUpload} />
            {/* 엑셀·양식 그룹 → 하나의 드롭다운으로 묶음 */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="text-[13px] gap-1">
                  <FileDown className="h-3.5 w-3.5" />엑셀·양식 <ChevronDown className="h-3 w-3 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuLabel className="text-[11px] text-muted-foreground">엑셀</DropdownMenuLabel>
                <DropdownMenuItem className="text-[13px] gap-2" disabled={bulkUploading} onClick={() => fileInputRef.current?.click()}>
                  <Upload className="h-3.5 w-3.5" />엑셀 일괄 등록
                </DropdownMenuItem>
                <DropdownMenuItem className="text-[13px] gap-2" onClick={downloadTemplate}>
                  <Download className="h-3.5 w-3.5" />엑셀 템플릿 받기
                </DropdownMenuItem>
                <DropdownMenuItem className="text-[13px] gap-2" onClick={handleExportXlsx}>
                  <FileDown className="h-3.5 w-3.5" />목록 내보내기 ({filtered.length})
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-[13px] gap-2" onClick={() => setGuideOpen(true)}>
                  <Info className="h-3.5 w-3.5" />업로드 형식 안내
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {jsonHelp}
            <span className="mx-1 h-5 w-px bg-border" aria-hidden />
            {/* 추가 그룹 — 색으로 구분 */}
            <Button size="sm" className="text-[13px] gap-1 bg-violet-600 hover:bg-violet-700 text-white" onClick={() => setAiGenOpen(true)}>
              <Sparkles className="h-4 w-4" />AI 생성
            </Button>
            <Button size="sm" variant="secondary" className="text-[13px] gap-1" onClick={() => setSetUploadOpen(true)}>
              <FileJson className="h-4 w-4" />JSON 업로드
            </Button>
            <Button size="sm" className="text-[13px] gap-1" onClick={() => {
              setEditQ({ ...defaultNewQuestion });
              setEditOpen(true);
            }}>
              <Plus className="h-4 w-4" />문제 추가
            </Button>
          </>}
          {tab === 'sets' && <>
            {jsonHelp}
            <Button variant="default" size="sm" className="text-[13px] gap-1" onClick={() => setSetUploadOpen(true)}>
              <FileJson className="h-4 w-4" />세트 업로드 (JSON)
            </Button>
          </>}
        </div>
      </div>

      {tab === 'sets' ? (
        <SetManageSection refreshKey={setRefreshKey} />
      ) : (<>

      {/* Filters */}
      <div className="flex gap-2 flex-wrap items-center">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="검색 (내용, 코드, 태그)"
            value={searchText}
            onChange={e => setSearchText(e.target.value)}
            className="pl-8 w-[200px] text-[12px] h-8"
          />
        </div>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-[100px] text-[12px] h-8"><SelectValue placeholder="유형" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-[12px]">전체 유형</SelectItem>
            {Object.entries(questionTypeLabels).map(([k, v]) => (
              <SelectItem key={k} value={k} className="text-[12px]">{v}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={axisFilter} onValueChange={setAxisFilter}>
          <SelectTrigger className="w-[110px] text-[12px] h-8"><SelectValue placeholder="축" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-[12px]">전체 축</SelectItem>
            {AXIS_ORDER.map(a => (
              <SelectItem key={a} value={a} className="text-[12px]">{AXIS_LABELS[a]}</SelectItem>
            ))}
            <SelectItem value="unclassified" className="text-[12px]">미분류</SelectItem>
          </SelectContent>
        </Select>
        <Select value={sectorFilter} onValueChange={setSectorFilter}>
          <SelectTrigger className="w-[100px] text-[12px] h-8"><SelectValue placeholder="분야" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-[12px]">전체 분야</SelectItem>
            {SECTOR_ORDER.map(k => (
              <SelectItem key={k} value={k} className="text-[12px]">{SECTOR_LABELS[k]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {['all', 'easy', 'medium', 'hard'].map(d => (
          <Button key={d} variant={diffFilter === d ? 'default' : 'outline'} size="sm" className="text-[12px] h-8" onClick={() => setDiffFilter(d)}>
            {d === 'all' ? '전체 난이도' : difficultyLabels[d as QuestionDifficulty]}
          </Button>
        ))}
        <TagFilterPopover allTags={tagStats} selected={tagFilter} onChange={setTagFilter} />
        {tagFilter.length > 0 && (
          <div className="flex gap-1 flex-wrap items-center">
            {tagFilter.map(t => (
              <Badge key={t} variant="secondary" className="text-[10px] gap-1 pr-1">
                #{t}
                <button onClick={() => setTagFilter(tagFilter.filter(x => x !== t))} className="hover:text-destructive text-[10px]">×</button>
              </Badge>
            ))}
          </div>
        )}
      </div>

      <Card className="overflow-x-auto">
        {/* 행 높이를 고르게: 고정 레이아웃 + 모든 칸 한 줄(넘치면 … / +N) */}
        <Table className="table-fixed min-w-[1060px]">
          <TableHeader>
            <TableRow>
              <TableHead className="w-[44px]">
                <Checkbox checked={allFilteredSelected} onCheckedChange={toggleSelectAll} />
              </TableHead>
              <TableHead className="text-[12px] w-[84px]">{renderSort("code","문제코드")}</TableHead>
              <TableHead className="text-[12px] w-[76px]">{renderSort("type","유형")}</TableHead>
              <TableHead className="text-[12px] w-[96px]">{renderSort("axis","축")}</TableHead>
              <TableHead className="text-[12px] w-[60px]">{renderSort("sector","분야")}</TableHead>
              <TableHead className="text-[12px] w-[64px]">{renderSort("difficulty","난이도")}</TableHead>
              <TableHead className="text-[12px]">{renderSort("content","문제 내용 (요약)")}</TableHead>
              <TableHead className="text-[12px] w-[230px]">{renderSort("tags","태그")}</TableHead>
              <TableHead className="text-[12px] w-[60px] text-center">{renderSort("max_score","배점")}</TableHead>
              <TableHead className="text-[12px] w-[80px]">{renderSort("created_at","등록일")}</TableHead>
              <TableHead className="text-[12px] w-[108px]">관리</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paged.map(q => {
              const item = compositionById.get(q.id);
              return (
              <TableRow key={q.id} className={cn('h-12 [&>td]:whitespace-nowrap [&>td]:overflow-hidden', selectedIds.has(q.id) && 'bg-muted/50')}>
                <TableCell className="py-2">
                  {canManage(q) && <Checkbox checked={selectedIds.has(q.id)} onCheckedChange={() => toggleSelect(q.id)} />}
                </TableCell>
                <TableCell className="text-[11px] py-2 font-mono text-muted-foreground">{q.code || '-'}</TableCell>
                <TableCell className="py-2">
                  <Badge variant="outline" className={cn("text-[10px] whitespace-nowrap", questionTypeColors[q.type as QuestionType] || '')}>
                    {questionTypeLabels[q.type as QuestionType] || q.type}
                  </Badge>
                </TableCell>
                <TableCell className="text-[11px] py-2">
                  {item?.axis ? AXIS_LABELS[item.axis] : <span className="text-muted-foreground">미분류</span>}
                </TableCell>
                <TableCell className="text-[11px] py-2">
                  {item?.sector ? SECTOR_LABELS[item.sector] : <span className="text-muted-foreground">-</span>}
                </TableCell>
                <TableCell className="py-2"><Badge variant="outline" className={cn("text-[10px] whitespace-nowrap", difficultyColors[q.difficulty])}>{difficultyLabels[q.difficulty]}</Badge></TableCell>
                <TableCell className="text-[12px] py-2">
                  <div className="flex min-w-0 items-center gap-1" title={q.content.split('\n')[0].replace('## ', '')}>
                    {q.is_active === false && <Badge variant="outline" className="text-[9px] px-1 py-0 flex-shrink-0 text-muted-foreground">비활성</Badge>}
                    <span className="truncate">{q.content.split('\n')[0].replace('## ', '')}</span>
                    {(q.attachments?.length > 0) && <Paperclip className="h-3 w-3 text-muted-foreground flex-shrink-0" />}
                    {q.allow_file_upload && <span className="text-[9px] text-primary flex-shrink-0">📤</span>}
                  </div>
                </TableCell>
                <TableCell className="py-2">
                  <div className="flex min-w-0 flex-nowrap items-center gap-1 overflow-hidden">
                    {((q.viewTags || []) as string[]).slice(0, 2).map((t: string) => (
                      <button
                        key={t}
                        onClick={() => setTagFilter(prev => prev.includes(t) ? prev : [...prev, t])}
                        title={`#${t} 필터 추가`}
                        className="min-w-0 shrink"
                      >
                        <Badge variant="secondary" className="block max-w-[96px] truncate text-[9px] px-1.5 py-0 whitespace-nowrap hover:bg-primary hover:text-primary-foreground cursor-pointer">
                          #{t}
                        </Badge>
                      </button>
                    ))}
                    {(q.viewTags || []).length > 2 && (
                      <span
                        className="shrink-0 rounded-full border px-1.5 text-[9px] text-muted-foreground"
                        title={((q.viewTags || []) as string[]).map((t) => `#${t}`).join('  ')}
                      >
                        +{(q.viewTags || []).length - 2}
                      </span>
                    )}
                    {(q.viewTags || []).length === 0 && <span className="text-[10px] text-muted-foreground">-</span>}
                  </div>
                </TableCell>
                <TableCell className="text-[12px] py-2 text-center">{q.max_score}점</TableCell>
                <TableCell className="text-[11px] py-2 text-muted-foreground whitespace-nowrap">
                  {format(new Date(q.created_at), 'yy.MM.dd')}
                </TableCell>
                <TableCell className="py-2">
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" className="h-7 w-7" title="응시자 미리보기" onClick={() => setPreviewQ(q)}><Eye className="h-3.5 w-3.5" /></Button>
                    {canManage(q) && (
                      <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => { setEditQ({ ...q }); setEditOpen(true); }}><Pencil className="h-3.5 w-3.5" /></Button>
                    )}
                    {canManage(q) && (
                      <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => handleDelete(q.id)}><Trash2 className="h-3.5 w-3.5" /></Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
              );
            })}
            {filtered.length === 0 && <TableRow><TableCell colSpan={11} className="text-center text-[12px] text-muted-foreground py-8">문제가 없습니다</TableCell></TableRow>}
          </TableBody>
        </Table>
        {sorted.length > 0 && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-t text-[12px] text-muted-foreground">
            <div>
              총 <span className="font-medium text-foreground">{sorted.length}</span>개 중{' '}
              <span className="font-medium text-foreground">{(page - 1) * pageSize + 1}</span>–
              <span className="font-medium text-foreground">{Math.min(page * pageSize, sorted.length)}</span>
            </div>
            <div className="flex items-center gap-2">
              <span>페이지당</span>
              <Select value={String(pageSize)} onValueChange={(v) => setPageSize(Number(v))}>
                <SelectTrigger className="h-7 w-[72px] text-[12px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[25, 50, 100, 200].map(n => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button variant="outline" size="sm" className="h-7" disabled={page <= 1} onClick={() => setPage(1)}>처음</Button>
              <Button variant="outline" size="sm" className="h-7" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>이전</Button>
              <span className="px-1">{page} / {totalPages}</span>
              <Button variant="outline" size="sm" className="h-7" disabled={page >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>다음</Button>
              <Button variant="outline" size="sm" className="h-7" disabled={page >= totalPages} onClick={() => setPage(totalPages)}>끝</Button>
            </div>
          </div>
        )}
      </Card>
      </>)}

      <AlertDialog open={guideOpen} onOpenChange={setGuideOpen}>
        <AlertDialogContent className="max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>업로드 형식 안내 (엑셀)</AlertDialogTitle>
            <AlertDialogDescription className="text-[11px] leading-relaxed whitespace-pre-wrap font-mono text-muted-foreground max-h-[50vh] overflow-y-auto select-all">
              {GUIDE_TEXT}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" size="sm" className="gap-1" onClick={handleCopyGuide}>
              {copiedGuide ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedGuide ? '복사됨' : '전체 복사'}
            </Button>
            <AlertDialogAction>닫기</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>문제 삭제 확인</AlertDialogTitle>
            <AlertDialogDescription>
              선택한 {selectedIds.size}개 문제를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingBulk}>취소</AlertDialogCancel>
            <AlertDialogAction onClick={handleBulkDelete} disabled={deletingBulk} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {deletingBulk ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
              삭제
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <QuestionEditDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        editQ={editQ}
        setEditQ={setEditQ}
        onSaved={fetchQuestions}
        orgId={activeOrgId}
      />

      <QuestionSetUploadDialog
        open={setUploadOpen}
        onOpenChange={setSetUploadOpen}
        onCommitted={() => { fetchQuestions(); setSetRefreshKey(k => k + 1); }}
      />

      <AiGenerateDialog
        open={aiGenOpen}
        onOpenChange={setAiGenOpen}
        onGenerated={fetchQuestions}
      />

      <SingleQuestionPreviewDialog
        open={!!previewQ}
        onOpenChange={(v) => { if (!v) setPreviewQ(null); }}
        question={previewQ}
      />
    </div>
  );
}
