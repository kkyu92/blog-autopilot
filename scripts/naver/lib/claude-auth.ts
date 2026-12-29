/**
 * 무인 작업(새벽 원고 생성)이 쓰는 Claude CLI 인증 상태 점검.
 *
 * 왜: 2026-12-20~12-29 대화형 로그인 만료(`this login reached its time limit and cannot be renewed`)로
 *     네이버 원고가 9일 동안 0편이었다. 알림 이슈는 매일 생겼지만 다른 경고 사이에 묻혔다.
 *     → 만료 며칠 전에 브리핑에서 미리 경고하고, 만료로 실패하면 이유와 고치는 법을 바로 보여 준다.
 * - 장기 토큰(CLAUDE_CODE_OAUTH_TOKEN, `claude setup-token`)을 쓰면 만료 걱정이 없다 (1년짜리).
 */
import { execFileSync } from 'node:child_process';

export const AUTH_FIX =
  '터미널에서 `claude setup-token` 실행 → 나온 토큰을 `.env.local`에 `CLAUDE_CODE_OAUTH_TOKEN=토큰` 한 줄로 추가 (값은 공유하지 말 것). 급하면 `claude auth login`으로 다시 로그인.';

const AUTH_ERR = /Failed to authenticate|reached its time limit|cannot be renewed|claude auth login|setup-token|Invalid API key|OAuth token has expired/i;

/** CLI 오류 메시지가 인증 문제인지 */
export function isAuthError(msg: string): boolean {
  return AUTH_ERR.test(msg);
}

export interface ClaudeAuthState {
  method: 'token' | 'login' | 'unknown';
  loggedIn: boolean;
  expiresAt?: string; // ISO
  daysLeft?: number;
  error?: string;
}

/** `claude auth status` 로 현재 환경(새벽 작업과 같은 .env.local 적용 상태)의 인증을 읽는다. 토큰 값은 다루지 않는다. */
export function claudeAuthState(now = new Date()): ClaudeAuthState {
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN) return { method: 'token', loggedIn: true };
  try {
    const out = execFileSync('claude', ['auth', 'status'], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
    const j = JSON.parse(out.slice(out.indexOf('{'))) as { loggedIn?: boolean; loginExpiresAt?: string };
    const st: ClaudeAuthState = { method: 'login', loggedIn: !!j.loggedIn };
    if (j.loginExpiresAt) {
      st.expiresAt = j.loginExpiresAt;
      st.daysLeft = Math.floor((new Date(j.loginExpiresAt).getTime() - now.getTime()) / 86_400_000);
    }
    return st;
  } catch (e) {
    return { method: 'unknown', loggedIn: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) };
  }
}

/** 브리핑용 한 줄 판정. warn=true 면 확인 필요로 센다. */
export function authLine(st: ClaudeAuthState, warnDays = 7): { text: string; warn: boolean } {
  if (st.method === 'token') return { text: 'Claude 인증: 장기 토큰 사용 (만료 걱정 없음)', warn: false };
  if (!st.loggedIn) return { text: `🚨 Claude 인증 안 됨 — 새벽 원고 생성이 멈춥니다. ${AUTH_FIX}${st.error ? ` (${st.error})` : ''}`, warn: true };
  if (st.daysLeft === undefined) return { text: 'Claude 인증: 로그인 사용 (만료일 모름) — 장기 토큰 전환 권장', warn: false };
  const d = st.expiresAt!.slice(0, 10);
  if (st.daysLeft <= warnDays) return { text: `🚨 Claude 로그인 ${d} 만료 (D-${Math.max(0, st.daysLeft)}) — 만료되면 새벽 원고 생성이 멈춥니다. ${AUTH_FIX}`, warn: true };
  return { text: `Claude 인증: 로그인 사용, ${d} 만료 (D-${st.daysLeft}) — 장기 토큰 전환 권장`, warn: false };
}
