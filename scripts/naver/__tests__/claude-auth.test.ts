import { describe, expect, it } from 'vitest';
import { authLine, isAuthError } from '../lib/claude-auth';

describe('isAuthError', () => {
  it('12/20 로그인 만료 오류를 인증 문제로 본다', () => {
    expect(isAuthError('claude CLI exit 1: Failed to authenticate: this login reached its time limit and cannot be renewed.')).toBe(true);
  });
  it('일반 실패는 인증 문제가 아니다', () => {
    expect(isAuthError('claude CLI exit 1 with empty stderr')).toBe(false);
  });
});

describe('authLine', () => {
  it('장기 토큰이면 경고하지 않는다', () => {
    expect(authLine({ method: 'token', loggedIn: true }).warn).toBe(false);
  });
  it('만료 7일 이내면 경고한다', () => {
    const r = authLine({ method: 'login', loggedIn: true, expiresAt: '2027-01-03T00:00:00Z', daysLeft: 3 });
    expect(r.warn).toBe(true);
    expect(r.text).toContain('setup-token');
  });
  it('여유가 있으면 경고하지 않고 전환만 권한다', () => {
    expect(authLine({ method: 'login', loggedIn: true, expiresAt: '2027-01-27T00:00:00Z', daysLeft: 29 }).warn).toBe(false);
  });
  it('로그인 안 됨은 경고한다', () => {
    expect(authLine({ method: 'unknown', loggedIn: false }).warn).toBe(true);
  });
});
