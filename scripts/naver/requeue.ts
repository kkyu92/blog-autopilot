/**
 * 실패한 원고를 다음 같은 갈래 슬롯에 끼워 넣는다 (원래 그 슬롯 원고는 하루 미룸).
 *
 * 왜: 발행 실패(예: 12/14 #22 카테고리 확인 오류)는 코드를 고친 뒤에도 원고가 failed 로 방치됐다.
 *     하루 편수(4편)를 지키면서 버리는 글 없이 다시 내보내기 위해 만들었다 (2026-12-15).
 *
 * 규칙
 * - status='failed' 만 받는다. failed = 발행 버튼을 누르기 전 실패라 다시 내보내도 중복 발행이 아니다.
 *   verify_failed(버튼 누른 뒤 실패)는 이미 올라갔을 수 있어 거부한다 → 블로그 글 목록을 먼저 확인할 것.
 * - 대상 슬롯: 오늘·내일 중 같은 갈래(생활 경제 am·pm / 부동산 noon·night) 슬롯 가운데
 *   시작까지 15분 넘게 남았고, 원고가 없거나 ready 인 첫 슬롯.
 * - 그 슬롯의 ready 원고는 다음 날 같은 슬롯으로 미룬다. 다음 날 그 슬롯이 이미 차 있으면 expired.
 *   (다음 날 03:30 생성은 원고가 있는 슬롯을 건너뛰므로, 미룬 원고가 그 자리를 채운다)
 *
 * 사용: tsx scripts/naver/requeue.ts --id=22          # 계획만 출력
 *       tsx scripts/naver/requeue.ts --id=22 --apply  # 적용
 */
import { getRow, kstDate, openQueueDb, rowForSlot, updateRow, type NaverSlot } from './lib/queue';

const SLOT_START: Record<NaverSlot, string> = { am: '07:30', noon: '12:00', pm: '18:00', night: '21:00' };
const TRACK_SLOTS: Record<'life' | 'realestate', NaverSlot[]> = { life: ['am', 'pm'], realestate: ['noon', 'night'] };

function arg(name: string): string | undefined {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
}

function nextDay(d: string): string {
  return new Date(new Date(`${d}T12:00:00+09:00`).getTime() + 86_400_000).toISOString().slice(0, 10);
}

function main() {
  const id = Number(arg('id'));
  const apply = process.argv.includes('--apply');
  const row = id ? getRow(id) : undefined;
  if (!row) throw new Error('--id=N (naver_queue 번호) 필요');
  if (row.status !== 'failed') {
    throw new Error(`#${id} 상태 ${row.status}: failed 만 다시 넣는다 (verify_failed 는 블로그 글 목록 확인 후 수동 처리)`);
  }
  const track = row.scheduled_slot === 'noon' || row.scheduled_slot === 'night' ? 'realestate' : 'life';

  const now = Date.now();
  const today = kstDate();
  let target: { date: string; slot: NaverSlot } | undefined;
  for (const date of [today, nextDay(today)]) {
    for (const slot of TRACK_SLOTS[track]) {
      const start = new Date(`${date}T${SLOT_START[slot]}:00+09:00`).getTime();
      if (start - now < 15 * 60_000) continue;
      const cur = rowForSlot(date, slot);
      if (!cur || cur.status === 'ready') {
        target = { date, slot };
        break;
      }
    }
    if (target) break;
  }
  if (!target) throw new Error('끼워 넣을 슬롯이 없음 (오늘·내일 같은 갈래 슬롯이 모두 지났거나 발행됨)');

  const displaced = rowForSlot(target.date, target.slot);
  const shiftDate = nextDay(target.date);
  const shiftTaken = displaced ? rowForSlot(shiftDate, target.slot) : undefined;

  console.log(`[naver-requeue] #${row.id} "${row.title}" → ${target.date} ${target.slot} (${SLOT_START[target.slot]})`);
  if (displaced) {
    console.log(
      shiftTaken
        ? `[naver-requeue] 원래 원고 #${displaced.id} "${displaced.title}" → expired (${shiftDate} ${target.slot} 은 #${shiftTaken.id} 가 있음)`
        : `[naver-requeue] 원래 원고 #${displaced.id} "${displaced.title}" → ${shiftDate} ${target.slot} 로 미룸`,
    );
  }
  if (!apply) {
    console.log('[naver-requeue] 계획만 출력함. 적용하려면 --apply');
    return;
  }

  openQueueDb().transaction(() => {
    if (displaced) {
      if (shiftTaken) updateRow(displaced.id, { status: 'expired' });
      else updateRow(displaced.id, { run_date: shiftDate });
    }
    updateRow(row.id, {
      run_date: target!.date,
      scheduled_slot: target!.slot,
      status: 'ready',
      retry_count: 0,
      error: `requeue: ${row.run_date} ${row.scheduled_slot} 실패분 (이전 오류: ${row.error ?? ''})`.slice(0, 500),
    });
  })();
  console.log('[naver-requeue] 적용 완료');
}

try {
  main();
} catch (err) {
  console.error(`[naver-requeue] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
