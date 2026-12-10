# GSC 수동 색인 요청 프로브 (2026-12)

핸드오프 `docs/handoff/2026-12-07-pc-migration.md` §3-1. 품질 점수 상위 글 12개 (니치당 4, 10/11 이후 발행)에
GSC URL 검사 → "색인 생성 요청"을 넣고 2주 뒤 재검사한다.

- 2주 뒤에도 색인 0 → 사이트 단위 품질/신뢰 판정으로 보고 §3-2~5 (사이트맵, mobile, 도메인, 콘텐츠) 방향 결정.
- 일부라도 색인 → 크롤 우선순위 문제. 요청이 효과 있다는 뜻이므로 신규 글 요청 루틴 검토.

## Baseline (2026-12-09, URL Inspection API)

12개 전부 `lastCrawlTime` 없음 = Google 이 한 번도 크롤하지 않음.
"Discovered - currently not indexed" 8개, "URL is unknown to Google" 4개.

| 니치 | 점수 | 발행일 | Baseline | URL |
|---|---|---|---|---|
| AS | 100 | 10-15 | Discovered | https://apt-signal.blogspot.com/2026/10/blog-post_419.html |
| AS | 99 | 10-27 | Discovered | https://apt-signal.blogspot.com/2026/10/blog-post_28.html |
| AS | 99 | 10-11 | Discovered | https://apt-signal.blogspot.com/2026/10/blog-post_12.html |
| AS | 98 | 11-22 | Unknown | https://apt-signal.blogspot.com/2026/11/3_0749463015.html |
| HS | 100 | 12-06 | Discovered | https://health-signal.blogspot.com/2026/12/blog-post_06.html |
| HS | 99 | 10-12 | Unknown | https://health-signal.blogspot.com/2026/10/blog-post_12.html |
| HS | 98 | 11-25 | Discovered | https://health-signal.blogspot.com/2026/11/blog-post_24.html |
| HS | 97 | 11-24 | Unknown | https://health-signal.blogspot.com/2026/11/blog-post_23.html |
| TS | 100 | 10-20 | Unknown | https://trip-signal.blogspot.com/2026/10/blog-post_295.html |
| TS | 99 | 10-23 | Discovered | https://trip-signal.blogspot.com/2026/10/blog-post_24.html |
| TS | 99 | 10-14 | Discovered | https://trip-signal.blogspot.com/2026/10/2026_042323466.html |
| TS | 98 | 11-22 | Discovered | https://trip-signal.blogspot.com/2026/11/135.html |

## 진행

- 색인 요청 일자: 2026-12-10 (클릭용 링크: `docs/gsc-index-probe-2026-12-links.md`)
- 재검사 예정: 2026-12-24 (URL Inspection API 로 12개 재조회)
