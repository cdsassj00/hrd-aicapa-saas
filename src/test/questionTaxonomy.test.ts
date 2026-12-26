import { describe, expect, it } from 'vitest';
import { axisOfCompetency, axisFromLabel, primaryAxis, parseSector, sectorFromInput, isCompetencyCode, primaryCompetencyCode } from '@/lib/questionTaxonomy';

describe('axisOfCompetency', () => {
  it('도출표대로 축을 준다', () => {
    expect(axisOfCompetency('CAP.B')).toBe('context');
    expect(axisOfCompetency('LIT')).toBe('context');
    expect(axisOfCompetency('CAP.E')).toBe('judgment');
    expect(axisOfCompetency('CAP.C')).toBe('execution');
    expect(axisOfCompetency('CAP.D')).toBe('execution');
    expect(axisOfCompetency('CAP.A')).toBe('completion');
    expect(axisOfCompetency('CAP.F')).toBe('improvement');
  });
  it('옛 프레임워크·모르는 코드는 null', () => {
    expect(axisOfCompetency('GEN')).toBeNull();
    expect(axisOfCompetency('')).toBeNull();
  });
});

describe('primaryAxis', () => {
  it('meta.axis 라벨이 우선한다', () => {
    expect(primaryAxis('개선 기획', [{ code: 'CAP.E' }])).toBe('improvement');
  });
  it('라벨이 없거나 모르면 가중치가 가장 큰 역량', () => {
    expect(primaryAxis(undefined, [{ code: 'CAP.E', weight: 0.5 }, { code: 'CAP.F', weight: 1 }])).toBe('improvement');
    expect(primaryAxis('기타', [{ code: 'CAP.E' }])).toBe('judgment');
  });
  it('동률이면 앞쪽, 도출 불가면 null', () => {
    expect(primaryAxis(null, [{ code: 'CAP.A' }, { code: 'CAP.E' }])).toBe('completion');
    expect(primaryAxis(null, [{ code: 'GEN' }])).toBeNull();
    expect(primaryAxis(null, [])).toBeNull();
  });
});

describe('sector', () => {
  it('parseSector 는 세 값만', () => {
    expect(parseSector('public')).toBe('public');
    expect(parseSector('edu')).toBeNull();
    expect(parseSector(undefined)).toBeNull();
  });
  it('sectorFromInput: sector > 태그 > common', () => {
    expect(sectorFromInput({ sector: 'private', tags: ['공공'] })).toBe('private');
    expect(sectorFromInput({ tags: ['공공'] })).toBe('public');
    expect(sectorFromInput({ tags: ['민간'] })).toBe('private');
    expect(sectorFromInput({})).toBe('common');
  });
});

it('isCompetencyCode', () => {
  expect(isCompetencyCode('CAP.F')).toBe(true);
  expect(isCompetencyCode('CAP.G')).toBe(false);
});

it('axisFromLabel 은 정확한 라벨만', () => {
  expect(axisFromLabel('판단·검증')).toBe('judgment');
  expect(axisFromLabel('판단 검증')).toBeNull();
});

describe('primaryCompetencyCode', () => {
  it('가중치가 가장 큰 코드', () => {
    expect(primaryCompetencyCode([{ code: 'CAP.A', weight: 1 }, { code: 'CAP.E', weight: 3 }])).toBe('CAP.E');
  });
  it('동률이면 앞쪽', () => {
    expect(primaryCompetencyCode([{ code: 'CAP.C', weight: 2 }, { code: 'CAP.D', weight: 2 }])).toBe('CAP.C');
    expect(primaryCompetencyCode([{ code: 'CAP.B' }, { code: 'CAP.F' }])).toBe('CAP.B');
  });
  it('모르는 코드는 건너뛴다', () => {
    expect(primaryCompetencyCode([{ code: 'GEN', weight: 9 }, { code: 'LIT', weight: 1 }])).toBe('LIT');
  });
  it('없으면 null', () => {
    expect(primaryCompetencyCode([])).toBeNull();
    expect(primaryCompetencyCode([{ code: 'GEN' }])).toBeNull();
  });
});
