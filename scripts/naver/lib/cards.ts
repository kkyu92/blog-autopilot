// 카드 그래픽 렌더러: HTML 템플릿을 Playwright 로 800×800 PNG 스크린샷한다 (sharp 미사용).
// 저장 위치는 리포 밖 ~/naver-blog-data/images/{key}/ (공개 리포에 이미지가 섞이지 않게).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

export interface Card {
  kind: 'cover' | 'points';
  heading: string;
  lines: string[];
  source: string;
}

export const IMAGE_ROOT = path.join(os.homedir(), 'naver-blog-data', 'images');

const PALETTES = [
  { bg: '#eef5fb', accent: '#13568f', sub: '#3a4a5a' },
  { bg: '#f3f9ec', accent: '#2f6b2a', sub: '#3d4a3a' },
  { bg: '#fdf6e9', accent: '#9a5b0b', sub: '#4a4234' },
  { bg: '#f4f1fa', accent: '#4b3a8c', sub: '#3f3a4d' },
];

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// 카드 높이는 고정하지 않고 내용에 맞춘다 (가로 800px, 위아래 여백 동일). #card 요소만 스크린샷한다.
export function cardHtml(card: Card, paletteIdx: number): string {
  const p = PALETTES[paletteIdx % PALETTES.length];
  const font = `'Apple SD Gothic Neo','Noto Sans KR',sans-serif`;
  const wrap = `width:800px;background:${p.bg};font-family:${font};box-sizing:border-box;padding:64px;`;
  const footer = `<div style="margin-top:48px;display:flex;justify-content:space-between;font-size:22px;color:#7a8794"><span>출처: ${esc(card.source)}</span><span>sik2eee</span></div>`;
  let inner: string;
  if (card.kind === 'cover') {
    inner = `<div style="width:72px;height:8px;background:${p.accent};border-radius:4px"></div>
      <div style="margin-top:40px;font-size:68px;line-height:1.25;font-weight:800;color:${p.accent};word-break:keep-all">${esc(card.heading)}</div>
      ${card.lines.map((l) => `<div style="margin-top:32px;font-size:36px;line-height:1.45;font-weight:600;color:${p.sub};word-break:keep-all">${esc(l)}</div>`).join('')}`;
  } else {
    inner = `<div style="font-size:48px;line-height:1.3;font-weight:800;color:${p.accent};word-break:keep-all">${esc(card.heading)}</div>
    <div style="margin-top:40px">
      ${card.lines
        .map(
          (l, i) => `<div style="display:flex;align-items:flex-start;margin-top:${i ? 28 : 0}px">
        <div style="flex:none;width:52px;height:52px;border-radius:26px;background:${p.accent};color:#fff;font-size:28px;font-weight:700;display:flex;align-items:center;justify-content:center">${i + 1}</div>
        <div style="margin-left:24px;padding-top:6px;font-size:34px;line-height:1.4;font-weight:600;color:${p.sub};word-break:keep-all">${esc(l.replace(/^\s*\d+\s*[.)]\s*/, ''))}</div></div>`, // 원형 번호와 겹치는 '1.' 제거
        )
        .join('')}
    </div>`;
  }
  return `<html><body style="margin:0"><div id="card" style="${wrap}">${inner}${footer}</div></body></html>`;
}

/** cards 를 PNG 로 렌더링하고 절대경로 목록을 반환 */
export async function renderCards(cards: Card[], key: string): Promise<string[]> {
  const dir = path.join(IMAGE_ROOT, key);
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 800 } });
    // 사용자 선택(12/10): 연두색 카드로 고정. 다른 색은 PALETTES 에 남겨 둔다.
    const palette = 1;
    const out: string[] = [];
    for (const [i, c] of cards.entries()) {
      await page.setContent(cardHtml(c, palette), { waitUntil: 'load' });
      const file = path.join(dir, `card-${i + 1}.png`);
      await page.locator('#card').screenshot({ path: file });
      out.push(file);
    }
    return out;
  } finally {
    await browser.close();
  }
}

/** 30일 지난 이미지 폴더 삭제 */
export function pruneOldImages(days = 30): number {
  if (!fs.existsSync(IMAGE_ROOT)) return 0;
  const cutoff = Date.now() - days * 86400_000;
  let n = 0;
  for (const d of fs.readdirSync(IMAGE_ROOT)) {
    const full = path.join(IMAGE_ROOT, d);
    if (fs.statSync(full).mtimeMs < cutoff) {
      fs.rmSync(full, { recursive: true, force: true });
      n++;
    }
  }
  return n;
}
