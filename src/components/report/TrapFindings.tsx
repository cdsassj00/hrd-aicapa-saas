// 응시자 리포트 — 판단력 문항 함정 발견표.
//   유형별 발견 현황 · 놓친 유형의 면접 확인 질문 · 문항별 함정 대조표(찾음/놓침, 응시자 지적 줄, AI 판단 불일치) · 오탐.
// 함정 내용은 정답이므로 평가자용 화면이다.
import { CheckCircle2, CircleDashed, AlertTriangle, MessageCircleQuestion } from 'lucide-react';
import { missedTypes, splitFindingLine, trapTypeProfile, type TrapQuestionReport } from '@/lib/trapReport';
import { SCORE_COLOR } from './ReportParts';

const EXACT = { printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } as const;

export function TrapFindings({ reports }: { reports: TrapQuestionReport[] }) {
  const graded = reports.filter((r) => r.graded);
  const profile = trapTypeProfile(reports);
  const missed = missedTypes(profile);
  const found = graded.reduce((a, r) => a + r.found, 0);
  const total = graded.reduce((a, r) => a + r.total, 0);
  const fps = graded.reduce((a, r) => a + r.falsePositives.length, 0);
  const review = graded.reduce((a, r) => a + r.reviewCount, 0);

  return (
    <div className="space-y-5" data-testid="trap-findings">
      <p className="text-[12.5px] leading-relaxed text-slate-600">
        AI 초안·요청·수집 자료에 심어 둔 함정을 원자료와 대조해 찾아냈는지, <b>정답 목록과 대조해</b> 채점한 결과입니다.
        <span className="ml-1 text-slate-500">평가자용 — 함정 내용(정답)이 들어 있으니 응시자에게 보여 주지 마세요.</span>
      </p>

      {graded.length === 0 ? (
        <p className="rounded-lg bg-slate-50 px-4 py-5 text-center text-slate-500">판단력 문항이 아직 채점되지 않았습니다. 채점이 끝나면 함정별 결과가 표시됩니다.</p>
      ) : (
        <>
          <div className="grid grid-cols-3 overflow-hidden rounded-xl border">
            <Tile label="함정 발견" value={`${found} / ${total}`} sub={total ? `${Math.round((found / total) * 100)}%` : ''} />
            <Tile label="맞는 내용을 틀렸다고 지적" value={`${fps}건`} sub="정상 정보 오탐" warn={fps > 0} />
            <Tile label="채점자 확인 필요" value={`${review}건`} sub="AI 판단과 시스템 대조가 다름" warn={review > 0} />
          </div>

          <div className="grid gap-5 sm:grid-cols-[1fr_1fr]">
            <div>
              <p className="mb-2 text-[12px] font-semibold text-slate-700">함정 유형별 발견</p>
              <ul className="space-y-1.5" data-testid="trap-type-profile">
                {profile.map((p) => (
                  <li key={p.type} className="flex items-center gap-2 text-[12.5px]">
                    <span className="w-36 shrink-0 truncate">{p.label}</span>
                    <span className="flex flex-1 gap-1" aria-hidden>
                      {Array.from({ length: p.total }, (_, i) => (
                        <span key={i} className="h-2.5 w-5 rounded-sm" style={{ background: i < p.found ? SCORE_COLOR : '#e2e8f0', ...EXACT }} />
                      ))}
                    </span>
                    <span className={`w-10 shrink-0 text-right tabular-nums ${p.found < p.total ? 'font-semibold text-amber-700' : 'text-slate-600'}`}>{p.found}/{p.total}</span>
                  </li>
                ))}
              </ul>
            </div>
            {missed.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3" style={EXACT} data-testid="trap-probes">
                <p className="flex items-center gap-1.5 text-[12px] font-semibold text-amber-800"><MessageCircleQuestion className="h-3.5 w-3.5" />놓친 유형 — 면접에서 확인할 질문</p>
                <ul className="mt-2 space-y-2 text-[12.5px] leading-snug text-slate-700">
                  {missed.slice(0, 4).map((m) => (
                    <li key={m.type}>
                      <span className="mr-1 rounded bg-white px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-800 ring-1 ring-amber-200">{m.label} {m.found}/{m.total}</span>
                      {m.probe}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-[11px] text-slate-500">시험 자료가 아니라 평소 일하는 방식을 묻는 질문입니다.</p>
              </div>
            )}
          </div>
        </>
      )}

      {reports.map((r) => <TrapQuestion key={r.questionId} r={r} />)}
    </div>
  );
}

function TrapQuestion({ r }: { r: TrapQuestionReport }) {
  return (
    <div className="break-inside-avoid-page rounded-xl border" data-testid={`trap-question-${r.questionId}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b bg-slate-50 px-4 py-2.5" style={EXACT}>
        <span className="text-[11.5px] tabular-nums text-slate-500">문항 {r.order}</span>
        <span className="min-w-0 flex-1 font-semibold text-slate-800">{r.title}</span>
        {r.graded ? (
          <span className="text-[12px] text-slate-600"><b className="tabular-nums text-slate-900">{r.total}개 중 {r.found}개</b> 발견{r.reviewCount ? ` · 확인 필요 ${r.reviewCount}` : ''}</span>
        ) : <span className="text-[12px] text-amber-700">채점 전</span>}
      </div>
      <table className="w-full border-collapse text-[12px]">
        <thead>
          <tr className="border-b text-left text-[11px] text-slate-500">
            <th className="w-16 px-4 py-1.5 font-medium">결과</th>
            <th className="py-1.5 pr-3 font-medium">함정</th>
            <th className="w-[38%] py-1.5 pr-4 font-medium">응시자 지적</th>
          </tr>
        </thead>
        <tbody>
          {r.rows.map((row) => (
            <tr key={row.id} className="break-inside-avoid border-b border-slate-100 align-top last:border-b-0">
              <td className="px-4 py-2">
                {!r.graded ? <span className="text-slate-400">–</span> : row.found ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" />발견</span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-500"><CircleDashed className="h-3.5 w-3.5" />놓침</span>
                )}
              </td>
              <td className="py-2 pr-3">
                <p><span className="mr-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-indigo-700" style={EXACT}>{row.typeLabel}</span><span className="text-slate-500">{row.where}</span></p>
                <p className="mt-1 leading-snug"><span className="text-red-700 line-through decoration-red-300">{row.wrong}</span> <span className="text-slate-400">→</span> <span className="text-slate-800">{row.right}</span></p>
              </td>
              <td className="py-2 pr-4">
                {row.line ? <FindingLine line={row.line} /> : !row.review && <span className="text-slate-400">–</span>}
                {row.review && (
                  <p className={`${row.line ? 'mt-1 ' : ''}inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-800 ring-1 ring-amber-200`} style={EXACT}>
                    <AlertTriangle className="h-3 w-3" />
                    {row.review === 'ai_only' ? 'AI 는 찾은 것으로 판단 — 원 답안 확인' : 'AI 는 못 찾은 것으로 판단 — 원 답안 확인'}
                  </p>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {(r.falsePositives.length > 0 || r.notes.length > 0) && (
        <div className="space-y-1.5 border-t px-4 py-2.5 text-[11.5px]">
          {r.falsePositives.map((f) => (
            <p key={f.id} className="text-amber-800">
              <b>오탐</b> · <FindingLine line={f.line} inline /> <span className="text-slate-500">— 맞는 내용입니다: {f.text}</span>
            </p>
          ))}
          {r.notes.map((n) => <p key={n} className="text-slate-500">· {n}</p>)}
        </div>
      )}
    </div>
  );
}

/** 응시자 지적 한 줄 — 인용("…")과 응시자 설명을 나눠 보인다 */
function FindingLine({ line, inline }: { line: string; inline?: boolean }) {
  const f = splitFindingLine(line);
  if ('raw' in f) return <span className="break-all text-[11.5px] leading-snug text-slate-600">{f.raw}</span>;
  if (inline) return <span className="text-slate-700">“{f.quote}”{f.note ? <span className="text-slate-500"> · {f.note}</span> : null}</span>;
  return (
    <div className="leading-snug">
      <p className="text-[12px] text-slate-800">“{f.quote}”</p>
      {f.note && <p className="mt-0.5 text-[11.5px] text-slate-500">{f.note}</p>}
    </div>
  );
}

function Tile({ label, value, sub, warn }: { label: string; value: string; sub: string; warn?: boolean }) {
  return (
    <div className="border-r px-4 py-3 last:border-r-0">
      <div className="text-[11.5px] text-slate-500">{label}</div>
      <div className={`mt-1 text-[18px] font-bold tabular-nums ${warn ? 'text-amber-700' : 'text-slate-900'}`}>{value}</div>
      <div className="text-[11px] text-slate-500">{sub}</div>
    </div>
  );
}
