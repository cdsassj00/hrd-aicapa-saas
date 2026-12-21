/** 선택 화면에 문항을 보여줄지 판정한다: 활성(또는 값 없음)은 항상, 비활성은 플랫폼 관리자이거나 이미 배정된 경우만. */
export function pickerVisible(
  q: { id: string; is_active?: boolean | null },
  opts: { isPlatformAdmin: boolean; assignedIds: ReadonlySet<string> },
): boolean {
  if (q.is_active !== false) return true;
  return opts.isPlatformAdmin || opts.assignedIds.has(q.id);
}

/** 이전·새 순서 목록을 비교해 삭제·삽입·순서변경만 계산한다. 유지 문항은 다시 넣지 않는다. */
export function planExamQuestionSave(
  prevIds: string[],
  nextIds: string[],
): {
  remove: string[];
  insert: { question_id: string; order_num: number }[];
  reorder: { question_id: string; order_num: number }[];
} {
  const prevIndex = new Map(prevIds.map((id, i) => [id, i]));
  const nextSet = new Set(nextIds);

  const remove = prevIds.filter(id => !nextSet.has(id));

  const insert: { question_id: string; order_num: number }[] = [];
  const reorder: { question_id: string; order_num: number }[] = [];
  nextIds.forEach((id, i) => {
    const prev = prevIndex.get(id);
    if (prev === undefined) {
      insert.push({ question_id: id, order_num: i + 1 });
    } else if (prev !== i) {
      reorder.push({ question_id: id, order_num: i + 1 });
    }
  });

  return { remove, insert, reorder };
}
