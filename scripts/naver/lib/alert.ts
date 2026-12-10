// 네이버 발행 알림: gh issue (label naver-alert). gh 실패 시 로컬 로그에만 남긴다.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LOG = path.join(os.homedir(), 'logs', 'naver-alert.log');
const REPO_DIR = path.resolve(__dirname, '../../..');

export async function alert(title: string, body: string): Promise<void> {
  const line = `${new Date().toISOString()} ${title} :: ${body.replace(/\s+/g, ' ').slice(0, 500)}\n`;
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.appendFileSync(LOG, line);
  if (process.env.NAVER_NO_ALERT === '1') return;
  await new Promise<void>((resolve) => {
    execFile(
      'gh',
      ['issue', 'create', '--title', `[naver] ${title}`, '--body', body.slice(0, 6000), '--label', 'naver-alert'],
      { cwd: REPO_DIR, timeout: 30_000 },
      (err) => {
        if (err) fs.appendFileSync(LOG, `${new Date().toISOString()} gh issue 실패: ${err.message}\n`);
        resolve();
      },
    );
  });
}
